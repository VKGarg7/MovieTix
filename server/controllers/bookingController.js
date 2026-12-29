import Show from '../models/Show.js';
import Booking from '../models/Booking.js';
import Movie from '../models/Movie.js';
import MenuItem from '../models/MenuItem.js';
import PriceWatch from '../models/PriceWatch.js';
import stripe from 'stripe';
import { inngest } from '../inngest/index.js';
import asyncHandler from '../utils/asyncHandler.js';
import AppError from '../utils/AppError.js';
import { buildSeatCapacityByRow, isSeatValidForScreen } from '../utils/seatId.js';
import { buildBookingIcs } from '../utils/calendarEvent.js';
import { buildPickupQrPng } from '../utils/qrCode.js';
import { verifyPickupToken } from '../utils/pickupToken.js';
import { isGoogleWalletConfigured, buildGoogleWalletSaveUrlForBooking, invalidateGoogleWalletPass } from '../utils/googleWallet.js';
import { occupySeatsAtomic, releaseSeatsAtomic, occupySeatsIfFree, releaseSeatsAndNotifyWaitlist, getSeatCapacityInfo } from '../utils/seatOperations.js';
import { SCREEN_WITH_THEATER, assertScreenBelongsToTheater, resolveTheaterContext } from '../utils/theaterScope.js';
import { loadOwnedBooking } from '../utils/bookingOwnership.js';
import { redeemCouponAtomic, releaseCouponAtomic } from './couponController.js';
import { computeDiscount } from '../utils/couponPricing.js';
import { fetchApplicableRules, computeShowPrice } from '../utils/dynamicPricing.js';
import { redeemPointsAtomic, refundRedeemedPoints, reverseEarnedPoints } from '../utils/loyaltyPoints.js';
import { redeemGiftCardAtomic, refundGiftCardAtomic } from '../utils/giftCardPricing.js';
import TicketTransfer from '../models/TicketTransfer.js';
import { isMysteryRevealed } from '../utils/mysteryMovie.js';
import { redeemBingePassCredit, refundBingePassCredit } from './subscriptionController.js';
import { isShowBingePassEligible } from '../utils/bingePassEligibility.js';
import { debitWalletAtomic, refundWalletAtomic } from '../utils/walletPricing.js';
import { isMovieAllowedForSubProfile } from '../utils/contentFilter.js';
import { getSeatReleaseStatus } from '../utils/seatReleases.js';
import { reverseFirstTimerBonusForBooking } from '../utils/firstTimerBonus.js';

const MAX_SNACK_QUANTITY_PER_ITEM = 10;

const resolveSnacks = async (requestedSnacks, theaterId) => {
    if (!Array.isArray(requestedSnacks) || requestedSnacks.length === 0) {
        return { snacks: [], snacksAmount: 0 };
    }

    const itemIds = requestedSnacks.map(s => s.menuItemId);
    const menuItems = await MenuItem.find({ _id: { $in: itemIds }, theaterId });
    const menuItemById = new Map(menuItems.map(m => [m._id.toString(), m]));

    const snacks = [];
    let snacksAmount = 0;

    for (const requested of requestedSnacks) {
        const quantity = requested.quantity;
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_SNACK_QUANTITY_PER_ITEM) {
            throw new AppError('Invalid snack quantity', 400, 'INVALID_INPUT');
        }

        const menuItem = menuItemById.get(requested.menuItemId);
        if (!menuItem || !menuItem.isAvailable) {
            throw new AppError(`"${menuItem?.name || 'A selected item'}" is no longer available`, 409, 'SNACK_UNAVAILABLE');
        }

        snacks.push({ menuItem: menuItem._id, name: menuItem.name, price: menuItem.price, quantity });
        snacksAmount += menuItem.price * quantity;
    }

    return { snacks, snacksAmount };
};


export const MAX_SEATS_PER_BOOKING = 5;
export const TICKET_PROTECTION_RATE = 0.08;
const TICKET_PROTECTION_REVIEW_THRESHOLD = 3;
const TICKET_PROTECTION_REVIEW_WINDOW = 10;


export const runBookingCheckout = async ({
    userId, showId, selectedSeats, couponCode, requestedSnacks, redeemPoints, origin,
    skipSeatLock = false, extraBookingFields = {}, onSeatRollback, useBingePassCredit = false, giftCardCode,
    walletSubProfileId, ticketProtection = false,
}) => {
    const rollbackSeats = onSeatRollback || (seats => releaseSeatsAndNotifyWaitlist(showId, seats));

    const showForSeatCheck = await Show.findById(showId).populate(SCREEN_WITH_THEATER);
    if (!showForSeatCheck || showForSeatCheck.isCancelled) {
        throw new AppError('Show not found', 404, 'SHOW_NOT_FOUND');
    }

    const seatCapacityByRow = buildSeatCapacityByRow(showForSeatCheck.screen);
    if (!selectedSeats.every(seat => isSeatValidForScreen(seat, seatCapacityByRow))) {
        throw new AppError('Invalid seat selection', 400, 'INVALID_SEATS');
    }
    const { lockedSeats } = getSeatReleaseStatus(showForSeatCheck);
    if (selectedSeats.some(seat => lockedSeats.includes(seat))) {
        throw new AppError('One or more selected seats have not been released yet', 409, 'SEATS_NOT_RELEASED');
    }

    const { theaterId, timezone: theaterTimezone } = resolveTheaterContext(showForSeatCheck);

    let showData;
    if (skipSeatLock) {
        showData = await Show.findById(showId).populate('movie');
        if (!showData) {
            throw new AppError('Show not found', 404, 'SHOW_NOT_FOUND');
        }
    } else {
        const seatConditions = selectedSeats.map(seat => ({ [`occupiedSeats.${seat}`]: { $exists: false } }));
        const seatUpdates = Object.fromEntries(selectedSeats.map(seat => [`occupiedSeats.${seat}`, userId]));

        showData = await Show.findOneAndUpdate(
            { _id: showId, $and: seatConditions },
            { $set: seatUpdates },
            { new: true }
        ).populate('movie');

        if(!showData) {
            const showExists = await Show.exists({ _id: showId });
            throw new AppError(
                showExists ? "Selected seats are not available" : "Show not found",
                showExists ? 409 : 404,
                showExists ? 'SEATS_UNAVAILABLE' : 'SHOW_NOT_FOUND'
            );
        }
    }

    const pricingRules = await fetchApplicableRules(theaterId);
    const computedSeatPrice = computeShowPrice(showData.showPrice, pricingRules, {
        showDateTime: showData.showDateTime,
        timezone: theaterTimezone,
        showId,
    });

    const originalAmount = computedSeatPrice * selectedSeats.length;
    const ticketProtectionFeeAmount = ticketProtection
        ? Math.round(originalAmount * TICKET_PROTECTION_RATE * 100) / 100
        : 0;
    let finalAmount = originalAmount;
    let discountAmount = 0;
    let redeemedCoupon = null;
    let bingePassCreditAmount = 0;
    let bingePassUsage = null;

    if (couponCode) {
        try {
            redeemedCoupon = await redeemCouponAtomic(couponCode, theaterId);
        } catch (error) {
            await rollbackSeats(selectedSeats);
            throw error;
        }
        discountAmount = computeDiscount(redeemedCoupon, originalAmount);
        finalAmount = originalAmount - discountAmount;

        if (finalAmount <= 0) {
            await releaseCouponAtomic(redeemedCoupon.code);
            await rollbackSeats(selectedSeats);
            throw new AppError('Coupon discount cannot cover the full booking amount', 400, 'COUPON_INVALID');
        }
    }

    let snacks;
    let snacksAmount;
    try {
        ({ snacks, snacksAmount } = await resolveSnacks(requestedSnacks, theaterId));
    } catch (error) {
        await rollbackSeats(selectedSeats);
        if (redeemedCoupon) {
            await releaseCouponAtomic(redeemedCoupon.code);
        }
        throw error;
    }

    if (useBingePassCredit) {
        try {
            const showEligible = await isShowBingePassEligible(showData, theaterId, theaterTimezone);
            if (!showEligible) {
                throw new AppError('This showtime is not eligible for a Binge Pass credit (peak/premium show)', 400, 'BINGE_PASS_NOT_ELIGIBLE');
            }

            bingePassCreditAmount = Math.min(computedSeatPrice * selectedSeats.length, finalAmount);
            finalAmount = Math.max(0, finalAmount - bingePassCreditAmount);
        } catch (error) {
            await rollbackSeats(selectedSeats);
            if (redeemedCoupon) {
                await releaseCouponAtomic(redeemedCoupon.code);
            }
            throw error;
        }
    }

    const booking = await Booking.create({
        user: userId,
        show: showId,
        amount: finalAmount + snacksAmount + ticketProtectionFeeAmount,
        originalAmount,
        couponCode: redeemedCoupon ? redeemedCoupon.code : null,
        discountAmount,
        bookedSeats: selectedSeats,
        snacks,
        snacksAmount,
        bingePassCreditUsed: useBingePassCredit,
        bingePassCreditAmount,
        ticketProtection: {
            purchased: ticketProtection,
            feeAmount: ticketProtectionFeeAmount,
        },
        ...extraBookingFields,
    })

    if (useBingePassCredit) {
        try {
            bingePassUsage = await redeemBingePassCredit({ userId, bookingId: booking._id, showId });
        } catch (error) {
            await rollbackSeats(selectedSeats);
            if (redeemedCoupon) {
                await releaseCouponAtomic(redeemedCoupon.code);
            }
            await Booking.findByIdAndDelete(booking._id);
            throw error;
        }
    }

    await PriceWatch.deleteOne({ user: userId, show: showId, status: 'active' });

    let pointsDiscountAmount = 0;
    if (redeemPoints) {
        try {
            pointsDiscountAmount = await redeemPointsAtomic(userId, booking._id.toString(), redeemPoints, finalAmount);
        } catch (error) {
            await rollbackSeats(selectedSeats);
            if (redeemedCoupon) {
                await releaseCouponAtomic(redeemedCoupon.code);
            }
            await Booking.findByIdAndDelete(booking._id);
            throw error;
        }

        finalAmount -= pointsDiscountAmount;

        if (finalAmount <= 0) {
            await refundRedeemedPoints(userId, booking._id.toString());
            await rollbackSeats(selectedSeats);
            if (redeemedCoupon) {
                await releaseCouponAtomic(redeemedCoupon.code);
            }
            await Booking.findByIdAndDelete(booking._id);
            throw new AppError('Points discount cannot cover the full booking amount', 400, 'POINTS_INVALID');
        }

        booking.pointsRedeemed = redeemPoints;
        booking.pointsDiscountAmount = pointsDiscountAmount;
        booking.amount = finalAmount + snacksAmount + ticketProtectionFeeAmount;
        await booking.save();
    }

    let giftCardAmountUsed = 0;
    let redeemedGiftCardCode = null;
    if (giftCardCode && finalAmount > 0) {
        try {
            const result = await redeemGiftCardAtomic(giftCardCode, finalAmount, userId);
            redeemedGiftCardCode = result.code;
            giftCardAmountUsed = result.amountUsed;
        } catch (error) {
            await rollbackSeats(selectedSeats);
            if (redeemedCoupon) {
                await releaseCouponAtomic(redeemedCoupon.code);
            }
            if (pointsDiscountAmount > 0) {
                await refundRedeemedPoints(userId, booking._id.toString());
            }
            await Booking.findByIdAndDelete(booking._id);
            throw error;
        }

        finalAmount -= giftCardAmountUsed;

        booking.giftCardCode = redeemedGiftCardCode;
        booking.giftCardAmountUsed = giftCardAmountUsed;
        booking.amount = finalAmount + snacksAmount + ticketProtectionFeeAmount;
        await booking.save();
    }

    if ((useBingePassCredit || giftCardAmountUsed > 0) && finalAmount <= 0
        && snacksAmount === 0 && ticketProtectionFeeAmount === 0) {
        booking.isPaid = true;
        booking.status = 'confirmed';
        booking.paymentLink = "";
        await booking.save();

        await inngest.send({
            name: 'app/show.booked',
            data: { bookingId: booking._id.toString() }
        });

        return { booking, session: null };
    }

    if (walletSubProfileId) {
        const totalDue = finalAmount + snacksAmount + ticketProtectionFeeAmount;
        try {
            await debitWalletAtomic(walletSubProfileId, totalDue);
        } catch (error) {
            await rollbackSeats(selectedSeats);
            if (redeemedCoupon) {
                await releaseCouponAtomic(redeemedCoupon.code);
            }
            if (pointsDiscountAmount > 0) {
                await refundRedeemedPoints(userId, booking._id.toString());
            }
            if (bingePassUsage) {
                await refundBingePassCredit({ userId, bookingId: booking._id });
            }
            if (giftCardAmountUsed > 0) {
                await refundGiftCardAtomic(redeemedGiftCardCode, giftCardAmountUsed);
            }
            await Booking.findByIdAndDelete(booking._id);
            throw error;
        }

        booking.isPaid = true;
        booking.status = 'confirmed';
        booking.paymentLink = "";
        booking.ticketProtection.feeCollected = ticketProtectionFeeAmount > 0;
        await booking.save();

        await inngest.send({
            name: 'app/show.booked',
            data: { bookingId: booking._id.toString() }
        });

        return { booking, session: null };
    }

    try {
        const stripeInstance = new stripe(process.env.STRIPE_SECRET_KEY);

        const lineItemName = showData.isMysteryMovie
            ? 'Mystery Movie Ticket'
            : showData.movie.title;

        const line_items = [];

        if (finalAmount > 0) {
            line_items.push({
                price_data: {
                    currency: 'usd',
                    product_data: {
                        name: lineItemName
                    },
                    unit_amount: Math.round(finalAmount * 100)
                },
                quantity: 1
            });
        }

        for (const snack of snacks) {
            line_items.push({
                price_data: {
                    currency: 'usd',
                    product_data: { name: snack.name },
                    unit_amount: Math.round(snack.price * 100),
                },
                quantity: snack.quantity,
            });
        }

        if (ticketProtectionFeeAmount > 0) {
            line_items.push({
                price_data: {
                    currency: 'usd',
                    product_data: { name: 'Ticket Protection (non-refundable when used)' },
                    unit_amount: Math.round(ticketProtectionFeeAmount * 100),
                },
                quantity: 1,
            });
        }

        const session = await stripeInstance.checkout.sessions.create({
            success_url: `${origin}/loading/my-bookings?booking=${booking._id}`,
            cancel_url: `${origin}/my-bookings`,
            line_items: line_items,
            mode: 'payment',
            metadata: {
                bookingId: booking._id.toString(),
            },
            expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
        })

        booking.paymentLink = session.url
        await booking.save()

        await inngest.send({
            name: 'app/checkpayment',
            data: {
                bookingId: booking._id.toString()
            }
        })

        return { booking, session };

    } catch (error) {
        await rollbackSeats(selectedSeats);
        if (redeemedCoupon) {
            await releaseCouponAtomic(redeemedCoupon.code);
        }
        if (pointsDiscountAmount > 0) {
            await refundRedeemedPoints(userId, booking._id.toString());
        }
        if (bingePassUsage) {
            await refundBingePassCredit({ userId, bookingId: booking._id });
        }
        if (giftCardAmountUsed > 0) {
            await refundGiftCardAtomic(redeemedGiftCardCode, giftCardAmountUsed);
        }
        if (walletSubProfileId) {
            await refundWalletAtomic(walletSubProfileId, finalAmount + snacksAmount);
        }
        await Booking.findByIdAndDelete(booking._id);
        throw error;
    }
};

export const createBooking = asyncHandler(async(req , res)=> {
    const {userId} = req.auth();
    const {
        showId, selectedSeats, couponCode, snacks: requestedSnacks, redeemPoints,
        useBingePassCredit, giftCardCode, ticketProtection = false,
    } = req.body;
    const {origin} =  req.headers;

    if (!showId || !Array.isArray(selectedSeats) || selectedSeats.length === 0) {
        throw new AppError('showId and selectedSeats are required', 400, 'INVALID_INPUT');
    }
    if (selectedSeats.length > MAX_SEATS_PER_BOOKING) {
        throw new AppError(`You can book at most ${MAX_SEATS_PER_BOOKING} seats`, 400, 'TOO_MANY_SEATS');
    }
    if (redeemPoints !== undefined && (!Number.isInteger(redeemPoints) || redeemPoints <= 0)) {
        throw new AppError('redeemPoints must be a positive integer', 400, 'INVALID_INPUT');
    }
    if (useBingePassCredit !== undefined && typeof useBingePassCredit !== 'boolean') {
        throw new AppError('useBingePassCredit must be a boolean', 400, 'INVALID_INPUT');
    }
    if (typeof ticketProtection !== 'boolean') {
        throw new AppError('ticketProtection must be a boolean', 400, 'INVALID_INPUT');
    }

    let walletSubProfileId;
    const extraBookingFields = {};

    if (req.actingProfile?.type === 'sub') {
        if (couponCode || giftCardCode || redeemPoints || useBingePassCredit) {
            throw new AppError('Sub-profile bookings can only be paid from the wallet', 400, 'WALLET_ONLY');
        }

        const show = await Show.findById(showId).populate('movie');
        if (!show) {
            throw new AppError('Show not found', 404, 'SHOW_NOT_FOUND');
        }
        if (!isMovieAllowedForSubProfile(show.movie, req.actingProfile.subProfileDoc)) {
            throw new AppError('This movie is not available for this profile', 403, 'CONTENT_FILTERED');
        }

        walletSubProfileId = req.actingProfile.subProfileId;
        extraBookingFields.bookedAsSubProfile = walletSubProfileId;
    }

    const { booking, session } = await runBookingCheckout({
        userId, showId, selectedSeats, couponCode, requestedSnacks, redeemPoints, origin, useBingePassCredit, giftCardCode,
        walletSubProfileId, extraBookingFields, ticketProtection,
    });

    req.log.info({ bookingId: booking._id.toString(), showId, userId }, 'Booking created, checkout session started');
    res.json({success: true, url: session?.url || null, isPaid: booking.isPaid});
});


export const getBookingStatus = asyncHandler(async(req, res) => {
    const {userId} = req.auth();
    const booking = await loadOwnedBooking(req.params.bookingId, userId);

    res.json({success: true, isPaid: booking.isPaid});
});


export const getBookingPickupQr = asyncHandler(async(req, res) => {
    const {userId} = req.auth();
    const booking = await loadOwnedBooking(req.params.bookingId, userId);

    if (!booking.isPaid) {
        throw new AppError('Only paid bookings have a pickup QR code', 400, 'BOOKING_NOT_PAID');
    }
    if (booking.snacks.length === 0) {
        throw new AppError('This booking has no concession pre-order', 400, 'NO_SNACKS_ORDERED');
    }

    const qrPng = await buildPickupQrPng(booking._id.toString(), booking.ticketNonce);

    res.set({
        'Content-Type': 'image/png',
        'Cache-Control': 'private, no-store',
    });
    res.send(qrPng);
});


export const verifyBookingPickup = asyncHandler(async(req, res) => {
    const { token } = req.body;

    const verified = verifyPickupToken(token);
    if (!verified) {
        throw new AppError('Invalid or tampered pickup code', 400, 'INVALID_PICKUP_TOKEN');
    }

    const booking = await Booking.findById(verified.bookingId).populate('user').populate({
        path: 'show',
        populate: [{ path: 'movie' }, SCREEN_WITH_THEATER],
    });
    if (!booking) {
        throw new AppError('Booking not found', 404, 'BOOKING_NOT_FOUND');
    }
    if (booking.ticketNonce !== verified.ticketNonce) {
        throw new AppError('This pickup code has been invalidated (ticket was transferred)', 400, 'INVALID_PICKUP_TOKEN');
    }

    assertScreenBelongsToTheater(booking.show?.screen, req.adminContext);

    if (!booking.isPaid) {
        throw new AppError('This booking has not been paid for', 400, 'BOOKING_NOT_PAID');
    }
    if (booking.snacks.length === 0) {
        throw new AppError('This booking has no concession pre-order', 400, 'NO_SNACKS_ORDERED');
    }

    const orderSummary = {
        bookingId: booking._id.toString(),
        customerName: booking.user?.name || 'Unknown customer',
        customerImage: booking.user?.image || null,
        movieTitle: booking.show?.movie?.title || null,
        theaterName: booking.show?.screen?.theater?.name || null,
        screenName: booking.show?.screen?.name || null,
        showDateTime: booking.show?.showDateTime || null,
        seats: booking.bookedSeats,
        amount: booking.amount,
        snacksAmount: booking.snacksAmount,
        createdAt: booking.createdAt,
    };

    const updated = await Booking.findOneAndUpdate(
        { _id: verified.bookingId, concessionPickedUp: false },
        { $set: { concessionPickedUp: true } },
        { new: true }
    );

    if (!updated) {
        throw new AppError('Concession order has already been picked up', 409, 'ALREADY_PICKED_UP');
    }

    req.log.info({ bookingId: verified.bookingId }, 'Concession order picked up');
    res.json({ success: true, message: 'Pickup confirmed', snacks: updated.snacks, order: orderSummary });
});


export const getBookingCalendar = asyncHandler(async(req, res) => {
    const {userId} = req.auth();
    const booking = await loadOwnedBooking(req.params.bookingId, userId);

    if (!booking.isPaid) {
        throw new AppError('Only paid bookings have a calendar event', 400, 'BOOKING_NOT_PAID');
    }

    const show = await Show.findById(booking.show).populate(SCREEN_WITH_THEATER);
    if (!show) {
        throw new AppError('Show not found', 404, 'SHOW_NOT_FOUND');
    }

    const movie = await Movie.findById(show.movie);
    if (!movie) {
        throw new AppError('Movie not found', 404, 'MOVIE_NOT_FOUND');
    }

    const revealed = isMysteryRevealed(show, { isPaid: booking.isPaid });
    const movieTitle = revealed ? movie.title : 'Mystery Movie';

    const icsContent = buildBookingIcs({
        movieTitle,
        runtimeMinutes: revealed ? (show.combinedRuntimeMinutes || movie.runtime) : null,
        showDateTime: show.showDateTime,
        theater: show.screen?.theater,
        bookingId: booking._id.toString(),
        isLiveEvent: show.isLiveEvent,
    });

    res.set({
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `attachment; filename="${movieTitle.replace(/[^a-z0-9]/gi, '_')}.ics"`,
    });
    res.send(icsContent);
});


export const getBookingWalletLink = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const booking = await loadOwnedBooking(req.params.bookingId, userId);

    if (!booking.isPaid) {
        throw new AppError('Only paid bookings have a wallet pass', 400, 'BOOKING_NOT_PAID');
    }
    if (!isGoogleWalletConfigured()) {
        throw new AppError('Google Wallet is not configured', 503, 'WALLET_NOT_CONFIGURED');
    }

    const saveUrl = await buildGoogleWalletSaveUrlForBooking(booking);
    if (!saveUrl) {
        throw new AppError('Failed to generate the wallet pass, please try again', 502, 'WALLET_GENERATION_FAILED');
    }

    res.json({ success: true, saveUrl });
});


const countPriorProtectionClaims = async (userId, bookingId) => {
    const recentBookings = await Booking.find({ user: userId, _id: { $ne: bookingId } })
        .sort({ createdAt: -1 })
        .limit(TICKET_PROTECTION_REVIEW_WINDOW - 1)
        .select('ticketProtection.invokedAt');
    const priorClaims = recentBookings.filter(item => item.ticketProtection?.invokedAt).length;
    return priorClaims >= TICKET_PROTECTION_REVIEW_THRESHOLD - 1;
};

const cancelAndRefundBooking = async ({
    req, res, booking, bookingId, userId, weatherRefund = false, ticketProtectionInvocation = null,
}) => {
    if (booking.status === 'cancelled') {
        throw new AppError('Booking is already cancelled', 409, 'ALREADY_CANCELLED');
    }
    if (booking.status === 'pending-cancellation') {
        throw new AppError('Booking cancellation is already being processed, please contact support', 409, 'CANCELLATION_PENDING');
    }
    if (!booking.isPaid) {
        throw new AppError('Only paid bookings can be cancelled', 400, 'BOOKING_NOT_PAID');
    }

    const show = await Show.findById(booking.show).populate(SCREEN_WITH_THEATER);
    if (!show) {
        throw new AppError('Show not found', 404, 'SHOW_NOT_FOUND');
    }
    if (!weatherRefund && !ticketProtectionInvocation) {
        const cutoffHours = show.screen?.theater?.cancellationPolicy?.cutoffHoursBeforeShow ?? 2;
        const cutoffMs = cutoffHours * 60 * 60 * 1000;
        if (show.showDateTime.getTime() - Date.now() < cutoffMs) {
            throw new AppError(`Bookings can only be cancelled at least ${cutoffHours} hour(s) before the showtime`, 400, 'CANCELLATION_WINDOW_PASSED');
        }
    }

    const claimFilter = { _id: booking._id, user: userId, status: 'confirmed', isPaid: true };
    if (weatherRefund) claimFilter.weatherRescheduleEligible = true;
    const claimUpdate = { $set: { status: 'pending-cancellation' } };
    if (ticketProtectionInvocation) {
        if (!booking.ticketProtection?.purchased || booking.ticketProtection.invokedAt) {
            throw new AppError('Ticket protection has already been used or was not purchased', 409, 'TICKET_PROTECTION_UNAVAILABLE');
        }
        if (show.showDateTime.getTime() <= Date.now()) {
            throw new AppError('Ticket protection must be used before showtime', 400, 'TICKET_PROTECTION_EXPIRED');
        }

        const reviewFlag = await countPriorProtectionClaims(userId, booking._id);
        claimFilter['ticketProtection.purchased'] = true;
        claimFilter['ticketProtection.invokedAt'] = null;
        claimUpdate.$set['ticketProtection.invokedAt'] = new Date();
        claimUpdate.$set['ticketProtection.reason'] = ticketProtectionInvocation.reason;
        claimUpdate.$set['ticketProtection.action'] = ticketProtectionInvocation.action;
        claimUpdate.$set['ticketProtection.reviewFlag'] = reviewFlag;
        claimUpdate.$set['ticketProtection.reviewFlaggedAt'] = reviewFlag ? new Date() : null;
    }
    const claimedBooking = await Booking.findOneAndUpdate(
        claimFilter,
        claimUpdate,
        { new: true }
    );
    if (!claimedBooking) {
        throw new AppError('Booking cancellation is already being processed', 409, 'CANCELLATION_PENDING');
    }
    booking = claimedBooking;

    try {
        await releaseSeatsAndNotifyWaitlist(booking.show, booking.bookedSeats);
        await TicketTransfer.updateMany(
            { booking: booking._id, status: 'pending' },
            { $set: { status: 'cancelled' } }
        );

        const protectionFeeRetained = Boolean(
            booking.ticketProtection?.purchased
            && (ticketProtectionInvocation || booking.ticketProtection.invokedAt)
        );
        if (booking.bookedAsSubProfile) {
            const refundAmount = protectionFeeRetained
                ? Math.max(0, booking.amount - (booking.ticketProtection?.feeAmount || 0))
                : booking.amount;
            await refundWalletAtomic(booking.bookedAsSubProfile, refundAmount);
        } else if (booking.paymentIntentId) {
            const stripeInstance = new stripe(process.env.STRIPE_SECRET_KEY);
            const refund = { payment_intent: booking.paymentIntentId };
            if (protectionFeeRetained) {
                const refundAmount = Math.round(Math.max(
                    0,
                    booking.amount - (booking.ticketProtection?.feeAmount || 0)
                ) * 100);
                if (refundAmount > 0) {
                    refund.amount = refundAmount;
                }
            }
            if (!protectionFeeRetained || refund.amount > 0) {
                await stripeInstance.refunds.create(refund);
            }
        }

        booking.status = 'cancelled';
        booking.isPaid = false;
        booking.weatherRescheduleEligible = false;
        booking.weatherRescheduleReason = null;
        if (booking.ticketProtection?.purchased && !booking.ticketProtection.invokedAt) {
            booking.ticketProtection.feeRefunded = true;
        }
        await booking.save();

        if (booking.couponCode) {
            await releaseCouponAtomic(booking.couponCode);
        }
        await reverseEarnedPoints(userId, bookingId);
        await reverseFirstTimerBonusForBooking(bookingId);
        if (booking.pointsRedeemed > 0) {
            await refundRedeemedPoints(userId, bookingId);
        }
        if (booking.bingePassCreditUsed) {
            await refundBingePassCredit({ userId, bookingId });
        }
        if (booking.giftCardAmountUsed > 0) {
            await refundGiftCardAtomic(booking.giftCardCode, booking.giftCardAmountUsed);
        }

        try {
            await invalidateGoogleWalletPass(bookingId);
        } catch (walletError) {
            req.log.error({ err: walletError, bookingId }, 'Failed to invalidate Google Wallet pass (non-critical)');
        }

        req.log.info({ bookingId, userId }, 'Booking cancelled and refunded');
        res.json({
            success: true,
            message: ticketProtectionInvocation
                ? 'Ticket protection refund initiated'
                : weatherRefund ? 'Weather refund initiated' : 'Booking cancelled and refund initiated',
        });
    } catch (error) {
        req.log.error({ err: error, bookingId }, 'Cancellation/refund failed; re-occupying seats for manual review');
        try {
            await occupySeatsAtomic(booking.show, booking.bookedSeats, userId);
        } catch (seatError) {
            req.log.error({ err: seatError, bookingId }, 'Failed to re-occupy seats after cancellation failure');
        }
        booking.status = 'pending-cancellation';
        await booking.save();
        throw error;
    }
};

const getRescheduleCandidatesForBooking = async (booking, currentShow) => {
    const windowEnd = new Date(Date.now() + RESCHEDULE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const seatsNeeded = booking.bookedSeats.length;
    const candidateShows = await Show.find({
        movie: currentShow.movie,
        showDateTime: { $gt: new Date(), $lte: windowEnd },
        isCancelled: { $ne: true },
        _id: { $ne: currentShow._id },
    }).populate(SCREEN_WITH_THEATER);

    return candidateShows
        .map(show => {
            const { availableSeatCount } = getSeatCapacityInfo(show);
            return {
                showId: show._id.toString(),
                showDateTime: show.showDateTime,
                theaterName: show.screen?.theater?.name,
                screenName: show.screen?.name,
                freeSeats: availableSeatCount,
            };
        })
        .filter(candidate => candidate.freeSeats >= seatsNeeded)
        .sort((a, b) => a.showDateTime - b.showDateTime);
};

export const getTicketProtectionRescheduleCandidates = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const booking = await loadOwnedBooking(req.params.bookingId, userId);
    if (!booking.isPaid || booking.status !== 'confirmed'
        || !booking.ticketProtection?.purchased || booking.ticketProtection.invokedAt) {
        throw new AppError('This booking is not eligible for ticket protection', 400, 'TICKET_PROTECTION_UNAVAILABLE');
    }

    const currentShow = await Show.findById(booking.show);
    if (!currentShow) throw new AppError('Show not found', 404, 'SHOW_NOT_FOUND');
    if (currentShow.showDateTime.getTime() <= Date.now()) {
        throw new AppError('Ticket protection must be used before showtime', 400, 'TICKET_PROTECTION_EXPIRED');
    }

    const candidates = await getRescheduleCandidatesForBooking(booking, currentShow);
    res.json({ success: true, candidates, windowDays: RESCHEDULE_WINDOW_DAYS });
});

const invokeTicketProtectionReschedule = async ({ req, res, booking, bookingId, userId, reason, newShowId }) => {
    if (typeof newShowId !== 'string' || !newShowId) {
        throw new AppError('newShowId is required to reschedule', 400, 'INVALID_INPUT');
    }
    const currentShow = await Show.findById(booking.show);
    if (!currentShow) throw new AppError('Show not found', 404, 'SHOW_NOT_FOUND');
    if (currentShow.showDateTime.getTime() <= Date.now()) {
        throw new AppError('Ticket protection must be used before showtime', 400, 'TICKET_PROTECTION_EXPIRED');
    }

    const candidates = await getRescheduleCandidatesForBooking(booking, currentShow);
    if (!candidates.some(candidate => candidate.showId === newShowId)) {
        throw new AppError('Selected show is not a valid reschedule target', 400, 'INVALID_RESCHEDULE_TARGET');
    }
    const newShow = await Show.findById(newShowId).populate('screen');
    if (!newShow) throw new AppError('Selected show is not a valid reschedule target', 400, 'INVALID_RESCHEDULE_TARGET');

    const seatCapacityByRow = buildSeatCapacityByRow(newShow.screen);
    const lockedSeatSet = new Set(getSeatReleaseStatus(newShow).lockedSeats);
    const freeSeatLabels = [];
    for (const [rowLabel, seatCount] of seatCapacityByRow) {
        for (let seatNum = 1; seatNum <= seatCount; seatNum++) {
            const seatId = `${rowLabel}${seatNum}`;
            if (!newShow.occupiedSeats?.[seatId] && !lockedSeatSet.has(seatId)) freeSeatLabels.push(seatId);
        }
    }
    const preferredSeats = booking.bookedSeats.filter(seat => freeSeatLabels.includes(seat));
    const remainingNeeded = booking.bookedSeats.length - preferredSeats.length;
    const chosenSeats = [
        ...preferredSeats,
        ...freeSeatLabels.filter(seat => !preferredSeats.includes(seat)).slice(0, remainingNeeded),
    ];

    if (chosenSeats.length < booking.bookedSeats.length) {
        throw new AppError('Selected show no longer has enough free seats', 409, 'SEATS_UNAVAILABLE');
    }

    const reviewFlag = await countPriorProtectionClaims(userId, booking._id);
    const originalShowId = booking.show;
    const originalSeats = booking.bookedSeats;
    const claim = await Booking.findOneAndUpdate(
        {
            _id: booking._id,
            user: userId,
            status: 'confirmed',
            isPaid: true,
            'ticketProtection.purchased': true,
            'ticketProtection.invokedAt': null,
        },
        {
            $set: {
                status: 'pending-reschedule',
                'ticketProtection.invokedAt': new Date(),
                'ticketProtection.reason': reason,
                'ticketProtection.action': 'reschedule',
                'ticketProtection.reviewFlag': reviewFlag,
                'ticketProtection.reviewFlaggedAt': reviewFlag ? new Date() : null,
            },
        },
        { new: true }
    );
    if (!claim) {
        throw new AppError('Ticket protection has already been used or is being processed', 409, 'TICKET_PROTECTION_UNAVAILABLE');
    }

    let claimedShow;
    try {
        claimedShow = await occupySeatsIfFree(newShowId, chosenSeats, userId);
    } catch (error) {
        await Booking.updateOne(
            { _id: claim._id, status: 'pending-reschedule' },
            {
                $set: { status: 'confirmed' },
                $unset: {
                    'ticketProtection.invokedAt': '',
                    'ticketProtection.reason': '',
                    'ticketProtection.action': '',
                    'ticketProtection.reviewFlag': '',
                    'ticketProtection.reviewFlaggedAt': '',
                },
            }
        );
        throw error;
    }
    if (!claimedShow) {
        await Booking.updateOne(
            { _id: claim._id, status: 'pending-reschedule' },
            {
                $set: { status: 'confirmed' },
                $unset: {
                    'ticketProtection.invokedAt': '',
                    'ticketProtection.reason': '',
                    'ticketProtection.action': '',
                    'ticketProtection.reviewFlag': '',
                    'ticketProtection.reviewFlaggedAt': '',
                },
            }
        );
        throw new AppError('Selected seats are no longer available, please choose another show', 409, 'SEATS_UNAVAILABLE');
    }

    try {
        await releaseSeatsAndNotifyWaitlist(originalShowId, originalSeats);
        claim.weatherRescheduleEligible = false;
        claim.weatherRescheduleReason = null;
        claim.weatherRescheduledFrom = claim.show;
        claim.weatherRescheduledAt = new Date();
        claim.show = newShowId;
        claim.bookedSeats = chosenSeats;
        claim.status = 'confirmed';
        await claim.save();
        req.log.info({ bookingId, reason, fromShow: currentShow._id, toShow: newShowId }, 'Ticket protection reschedule completed');
        res.json({ success: true, message: 'Booking rescheduled using ticket protection', booking: claim });
    } catch (error) {
        req.log.error({ err: error, bookingId }, 'Protected reschedule failed; restoring original seats and claim state');
        await releaseSeatsAtomic(newShowId, chosenSeats);
        await occupySeatsAtomic(originalShowId, originalSeats, userId);
        await Booking.updateOne(
            { _id: claim._id, status: 'pending-reschedule' },
            {
                $set: { status: 'confirmed' },
                $unset: {
                    'ticketProtection.invokedAt': '',
                    'ticketProtection.reason': '',
                    'ticketProtection.action': '',
                    'ticketProtection.reviewFlag': '',
                    'ticketProtection.reviewFlaggedAt': '',
                },
            }
        );
        throw error;
    }
};

export const invokeTicketProtection = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { bookingId } = req.params;
    const { action, reason, newShowId } = req.body;
    const allowedReasons = ['illness', 'transit-failure', 'work-emergency', 'other'];

    if (!['refund', 'reschedule'].includes(action) || !allowedReasons.includes(reason)) {
        throw new AppError('Choose a valid protection action and reason', 400, 'INVALID_INPUT');
    }

    const booking = await loadOwnedBooking(bookingId, userId);
    if (!booking.isPaid || booking.status !== 'confirmed'
        || !booking.ticketProtection?.purchased || booking.ticketProtection.invokedAt) {
        throw new AppError('This booking is not eligible for ticket protection', 400, 'TICKET_PROTECTION_UNAVAILABLE');
    }

    if (action === 'reschedule') {
        return invokeTicketProtectionReschedule({ req, res, booking, bookingId, userId, reason, newShowId });
    }

    await cancelAndRefundBooking({
        req,
        res,
        booking,
        bookingId,
        userId,
        ticketProtectionInvocation: { reason, action },
    });
});

export const cancelBooking = asyncHandler(async(req, res) => {
    const {userId} = req.auth();
    const {bookingId} = req.params;
    const booking = await loadOwnedBooking(bookingId, userId);

    await cancelAndRefundBooking({ req, res, booking, bookingId, userId });
});

export const refundWeatherEligibleBooking = asyncHandler(async(req, res) => {
    const { userId } = req.auth();
    const { bookingId } = req.params;
    const booking = await loadOwnedBooking(bookingId, userId);
    if (!booking.isPaid || booking.status !== 'confirmed' || !booking.weatherRescheduleEligible) {
        throw new AppError('Only paid, confirmed, weather-eligible bookings can use the weather refund', 400, 'NOT_WEATHER_ELIGIBLE');
    }

    await cancelAndRefundBooking({ req, res, booking, bookingId, userId, weatherRefund: true });
});

const RESCHEDULE_WINDOW_DAYS = 7;

export const getRescheduleCandidates = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { bookingId } = req.params;

    const booking = await loadOwnedBooking(bookingId, userId);
    if (!booking.isPaid || booking.status !== 'confirmed') {
        throw new AppError('Only paid, confirmed bookings are eligible for a weather reschedule', 400, 'NOT_WEATHER_ELIGIBLE');
    }
    if (!booking.weatherRescheduleEligible) {
        throw new AppError('This booking is not currently eligible for a weather reschedule', 400, 'NOT_WEATHER_ELIGIBLE');
    }

    const currentShow = await Show.findById(booking.show);
    if (!currentShow) {
        throw new AppError('Show not found', 404, 'SHOW_NOT_FOUND');
    }

    const candidates = await getRescheduleCandidatesForBooking(booking, currentShow);
    const seatsNeeded = booking.bookedSeats.length;

    req.log.info({ bookingId, candidateCount: candidates.length }, 'Weather reschedule candidates fetched');

    if (candidates.length === 0) {
        return res.json({ success: true, eligible: true, seatsNeeded, candidates: [], fallback: 'refund' });
    }

    res.json({ success: true, eligible: true, seatsNeeded, candidates });
});


export const executeReschedule = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { bookingId } = req.params;
    const { newShowId } = req.body;

    if (!newShowId || typeof newShowId !== 'string') {
        throw new AppError('newShowId is required', 400, 'INVALID_INPUT');
    }

    const booking = await loadOwnedBooking(bookingId, userId);
    if (!booking.isPaid || booking.status !== 'confirmed') {
        throw new AppError('Only paid, confirmed bookings are eligible for a weather reschedule', 400, 'NOT_WEATHER_ELIGIBLE');
    }
    if (!booking.weatherRescheduleEligible) {
        throw new AppError('This booking is not currently eligible for a weather reschedule', 400, 'NOT_WEATHER_ELIGIBLE');
    }
    if (newShowId === booking.show) {
        throw new AppError('newShowId must be different from the current show', 400, 'INVALID_INPUT');
    }

    const currentShow = await Show.findById(booking.show);
    if (!currentShow) {
        throw new AppError('Show not found', 404, 'SHOW_NOT_FOUND');
    }

    const now = new Date();
    const windowEnd = new Date(now.getTime() + RESCHEDULE_WINDOW_DAYS * 24 * 60 * 60 * 1000);

    const newShow = await Show.findOne({
        _id: newShowId,
        movie: currentShow.movie,
        showDateTime: { $gt: now, $lte: windowEnd },
        isCancelled: { $ne: true },
    }).populate('screen');
    if (!newShow) {
        throw new AppError('Selected show is not a valid reschedule target', 400, 'INVALID_RESCHEDULE_TARGET');
    }

    const seatCapacityByRow = buildSeatCapacityByRow(newShow.screen);
    const lockedSeatSet = new Set(getSeatReleaseStatus(newShow).lockedSeats);
    const freeSeatLabels = [];
    for (const [rowLabel, seatCount] of seatCapacityByRow) {
        for (let seatNum = 1; seatNum <= seatCount; seatNum++) {
            const seatId = `${rowLabel}${seatNum}`;
            if (!newShow.occupiedSeats?.[seatId] && !lockedSeatSet.has(seatId)) freeSeatLabels.push(seatId);
        }
    }

    const seatsNeeded = booking.bookedSeats.length;
    const preferredSeats = booking.bookedSeats.filter(seat => freeSeatLabels.includes(seat));
    const remainingNeeded = seatsNeeded - preferredSeats.length;
    const fillerSeats = freeSeatLabels.filter(seat => !preferredSeats.includes(seat)).slice(0, remainingNeeded);
    const chosenSeats = [...preferredSeats, ...fillerSeats];

    if (chosenSeats.length < seatsNeeded) {
        throw new AppError('Selected show no longer has enough free seats', 409, 'SEATS_UNAVAILABLE');
    }

    const claimedShow = await occupySeatsIfFree(newShowId, chosenSeats, userId);
    if (!claimedShow) {
        throw new AppError('Selected seats are no longer available, please choose another show', 409, 'SEATS_UNAVAILABLE');
    }

    try {
        await releaseSeatsAndNotifyWaitlist(booking.show, booking.bookedSeats);

        booking.weatherRescheduledFrom = booking.show;
        booking.show = newShowId;
        booking.bookedSeats = chosenSeats;
        booking.weatherRescheduleEligible = false;
        booking.weatherRescheduleReason = null;
        booking.weatherRescheduledAt = new Date();
        await booking.save();

        req.log.info({ bookingId, fromShow: booking.weatherRescheduledFrom, toShow: newShowId }, 'Booking rescheduled due to weather advisory');
        res.json({ success: true, message: 'Booking rescheduled', booking });
    } catch (error) {
        req.log.error({ err: error, bookingId }, 'Reschedule failed after claiming new seats, rolling back');
        await releaseSeatsAtomic(newShowId, chosenSeats);
        await occupySeatsAtomic(booking.show, booking.bookedSeats, userId);
        throw error;
    }
});


export const getOccupiedSeats = asyncHandler(async(req, res) => {
    const {showId} = req.params;
    const showData = await Show.findById(showId).populate('screen');

    if (!showData || showData.isCancelled) {
        throw new AppError('Show not found', 404, 'SHOW_NOT_FOUND');
    }

    const occupiedSeats = Object.keys(showData.occupiedSeats)
    const releaseStatus = getSeatReleaseStatus(showData);

    req.log.debug({ showId, occupiedCount: occupiedSeats.length }, 'Seat availability polled');
    res.json({
        success: true,
        occupiedSeats,
        lockedSeats: releaseStatus.lockedSeats,
        releaseSchedule: showData.releaseSchedule || [],
        releasedSeatCount: releaseStatus.releasedSeatCount,
        lockedSeatCount: releaseStatus.lockedSeatCount,
        nextReleaseAt: releaseStatus.nextReleaseAt,
    })
});
