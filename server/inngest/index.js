import { Inngest } from "inngest";
import User from "../models/User.js";
import Booking from "../models/Booking.js";
import GroupBooking from "../models/GroupBooking.js";
import GiftCard from "../models/GiftCard.js";
import ShowtimePoll from "../models/ShowtimePoll.js";
import MatchSession from "../models/MatchSession.js";
import CinemaPassport from "../models/CinemaPassport.js";
import DebateRoom from "../models/DebateRoom.js";
import PricingRule from "../models/PricingRule.js";
import { qualifiesForFlashSeats, FLASH_SEATS_WINDOW_HOURS, FLASH_SEATS_DISCOUNT_PERCENT } from "../utils/flashSeats.js";
import PointsTransaction from "../models/PointsTransaction.js";
import { findNewlyReachedMilestones } from "../utils/passportMilestones.js";
import { CANCELLED_STATUSES } from "../controllers/userController.js";
import Show from "../models/Show.js";
import Follow from "../models/Follow.js";
import sendEmail from "../configs/nodeMailer.js";
import { logger } from "../configs/logger.js";
import { buildBookingIcs } from "../utils/calendarEvent.js";
import { buildPickupQrPng } from "../utils/qrCode.js";
import { formatInZone } from "../utils/timezone.js";
import { SCREEN_WITH_THEATER, resolveTheaterContext, getScreenIdsForTheater } from "../utils/theaterScope.js";
import { releaseSeatsAtomic, releaseSeatsAndNotifyWaitlist } from "../utils/seatOperations.js";
import Waitlist from "../models/Waitlist.js";
import { offerSeatsToWaitlist, CLAIM_WINDOW_MINUTES } from "../utils/waitlistOffers.js";
import { releaseCouponAtomic } from "../controllers/couponController.js";
import { revertClaimsToUnclaimed } from "../utils/groupBookingClaims.js";
import { refundRedeemedPoints } from "../utils/loyaltyPoints.js";
import { refundGiftCardAtomic } from "../utils/giftCardPricing.js";
import { assignReferralCode, attributeReferral } from "../utils/referrals.js";
import { renderEmail, highlight } from "../utils/emailTemplate.js";
import { isMysteryRevealed } from "../utils/mysteryMovie.js";
import PriceWatch from "../models/PriceWatch.js";
import { getComputedPriceForShow } from "../utils/dynamicPricing.js";
import { refundBingePassCredit } from "../controllers/subscriptionController.js";
import { buildGoogleWalletSaveUrlForBooking } from "../utils/googleWallet.js";
import TicketTransfer from "../models/TicketTransfer.js";
import CommunityScreeningRequest from "../models/CommunityScreeningRequest.js";
import { estimateTravelMinutes } from "../utils/directionsClient.js";
import SeatAuction from "../models/SeatAuction.js";
import { runBookingCheckout } from "../controllers/bookingController.js";
import { getActiveSevereAdvisories } from "../utils/weatherAdvisory.js";
import Movie from "../models/Movie.js";
import Theater from "../models/Theater.js";
import AnniversarySuggestion from "../models/AnniversarySuggestion.js";
import {
  findQualifyingAnniversary,
  computeOccupancyConfidence,
  buildRationale,
  buildMarketingCopy,
} from "../utils/anniversarySuggestions.js";

export const inngest = new Inngest({ id: "movie-ticket-booking" });

const syncUserCreation = inngest.createFunction(
  { id: 'sync-user-from-clerk' },
  { event: 'clerk/user.created' },
  async ({ event }) => {
    const { id, first_name, last_name, email_addresses, image_url, unsafe_metadata } = event.data
    const userData = {
      _id: id,
      email: email_addresses[0].email_address,
      name: first_name + ' ' + last_name,
      image: image_url
    }
    await User.create(userData)
    await assignReferralCode(id)

    const referralCode = unsafe_metadata?.referralCode;
    if (referralCode) {
      await attributeReferral(id, referralCode)
    }
  }
)


const syncUserDeletion = inngest.createFunction(
  { id: 'delete-user-from-clerk' },
  { event: 'clerk/user.deleted' },
  async ({ event }) => {
    const { id } = event.data
    await User.findByIdAndDelete(id)
  }
)


const syncUserUpdation = inngest.createFunction(
  { id: 'update-user-from-clerk' },
  { event: 'clerk/user.updated' },
  async ({ event }) => {
    const { id, first_name, last_name, email_addresses, image_url } = event.data
    const userData = {
      _id: id,
      email: email_addresses[0].email_address,
      name: first_name + ' ' + last_name,
      image: image_url
    }
    await User.findByIdAndUpdate(id, userData)
  }
)

const releaseSeatsAndDeleteBooking = inngest.createFunction(
  { id: 'release-seats-date-booking' },
  { event: 'app/checkpayment' },
  async ({ event, step }) => {
    const tenMinutesLater = new Date(Date.now() + 10 * 60 * 1000);
    await step.sleepUntil('wait-for-10-minutes', tenMinutesLater);

    await step.run('check-payment-status', async () => {
      const bookingId = event.data.bookingId;
      const booking = await Booking.findById(bookingId)

      if (!booking.isPaid) {
        await releaseSeatsAndNotifyWaitlist(booking.show, booking.bookedSeats);
        if (booking.groupBookingId) {
          await revertClaimsToUnclaimed(booking.groupBookingId, booking.bookedSeats);
        }
        if (booking.couponCode) {
          await releaseCouponAtomic(booking.couponCode);
        }
        if (booking.pointsRedeemed > 0) {
          await refundRedeemedPoints(booking.user, booking._id.toString());
        }
        if (booking.bingePassCreditUsed) {
          await refundBingePassCredit({ userId: booking.user, bookingId: booking._id });
        }
        if (booking.giftCardAmountUsed > 0) {
          await refundGiftCardAtomic(booking.giftCardCode, booking.giftCardAmountUsed);
        }
        await Booking.findByIdAndDelete(booking._id)
        logger.info({ bookingId }, 'Unpaid booking expired, seats released');
      }
    })
  }
)

const expireGroupBooking = inngest.createFunction(
  { id: 'expire-group-booking' },
  { event: 'app/group-booking.expire' },
  async ({ event, step }) => {
    const { groupBookingId, expiresAt } = event.data;
    await step.sleepUntil('wait-until-group-expiry', new Date(expiresAt));

    await step.run('release-unclaimed-and-unpaid-seats', async () => {
      const group = await GroupBooking.findById(groupBookingId);
      if (!group || group.status !== 'active') {
        logger.info({ groupBookingId }, 'Group booking already inactive at expiry time, skipping');
        return;
      }

      const unpaidClaims = group.claims.filter(c => !c.isPaid);
      const seatsToRelease = unpaidClaims.map(c => c.seat);

      const orphanedBookingIds = unpaidClaims.filter(c => c.bookingId).map(c => c.bookingId);
      if (orphanedBookingIds.length) {
        await Booking.updateMany(
          { _id: { $in: orphanedBookingIds }, isPaid: false },
          { $set: { status: 'cancelled' } }
        );
      }

      if (seatsToRelease.length) {
        await releaseSeatsAndNotifyWaitlist(group.show, seatsToRelease);
      }

      group.status = 'expired';
      await group.save();

      logger.info({ groupBookingId, releasedCount: seatsToRelease.length }, 'Group booking expired, unclaimed/unpaid seats released');
    })
  }
)

const expireShowtimePoll = inngest.createFunction(
  { id: 'expire-showtime-poll' },
  { event: 'app/showtime-poll.expire' },
  async ({ event, step }) => {
    const { pollId, expiresAt } = event.data;
    await step.sleepUntil('wait-until-poll-expiry', new Date(expiresAt));

    await step.run('mark-expired-if-still-active', async () => {
      const poll = await ShowtimePoll.findOneAndUpdate(
        { _id: pollId, status: 'active' },
        { $set: { status: 'expired' } },
        { new: true }
      ).populate({ path: 'candidateShows.show', populate: { path: 'movie' } });
      if (!poll) return;

      const organizer = await User.findById(poll.organizerId);
      if (!organizer) return;

      const manageUrl = `${process.env.CLIENT_URL}/showtime-poll/${poll._id}/manage`;

      await sendEmail({
        to: organizer.email,
        subject: 'Your Squad Sync poll expired without a clear winner',
        body: renderEmail({
          greetingName: organizer.name,
          bodyHtml: `
            <p>Your showtime poll for ${highlight(poll.candidateShows.map(c => c.show?.movie?.title).find(Boolean) || 'your movie night')}
               expired before a winner was reached.</p>
            <p><a href="${manageUrl}">Open the poll</a> to break the tie and start the group booking manually.</p>
          `,
          closingLine: 'No rush — the candidate shows are still there until you decide.',
        }),
      });

      logger.info({ pollId }, 'Showtime poll expired without quorum, organizer notified');
    });
  }
)

const notifyShowtimePollClosed = inngest.createFunction(
  { id: 'notify-showtime-poll-closed' },
  { event: 'app/showtime-poll.closed' },
  async ({ event }) => {
    const { pollId, groupBookingId } = event.data;

    const poll = await ShowtimePoll.findById(pollId).populate({ path: 'winningShow', populate: { path: 'movie' } });
    if (!poll) return;

    const organizer = await User.findById(poll.organizerId);
    if (!organizer) return;

    const manageUrl = `${process.env.CLIENT_URL}/group-booking/${groupBookingId}/manage`;
    const movieTitle = poll.winningShow?.movie?.title || 'your movie night';

    await sendEmail({
      to: organizer.email,
      subject: `The votes are in: "${movieTitle}" it is!`,
      body: renderEmail({
        greetingName: organizer.name,
        bodyHtml: `
          <p>Your Squad Sync poll closed — ${highlight(`"${movieTitle}"`)} won the vote, and a group booking has been created.</p>
          <p><a href="${manageUrl}">Manage the group booking</a> and share the join link with your friends so they can claim seats.</p>
        `,
        closingLine: 'See you at the movies!',
      }),
    });

    logger.info({ pollId, groupBookingId }, 'Showtime poll outcome notification sent to organizer');
  }
)

const expireMatchSession = inngest.createFunction(
  { id: 'expire-match-session' },
  { event: 'app/match-session.expire' },
  async ({ event, step }) => {
    const { sessionId, expiresAt } = event.data;
    await step.sleepUntil('wait-until-session-expiry', new Date(expiresAt));

    await step.run('mark-expired-if-still-active', async () => {
      const session = await MatchSession.findOneAndUpdate(
        { _id: sessionId, status: 'active' },
        { $set: { status: 'expired' } },
        { new: true }
      );
      if (!session) return;

      const host = await User.findById(session.hostId);
      if (!host) return;

      const manageUrl = `${process.env.CLIENT_URL}/movie-match/${session._id}/manage`;

      await sendEmail({
        to: host.email,
        subject: 'Your Movie Match session expired without everyone swiping',
        body: renderEmail({
          greetingName: host.name,
          bodyHtml: `
            <p>Your Movie Match session expired before everyone finished swiping.</p>
            <p><a href="${manageUrl}">Open the session</a> to see the closest match and start a poll or booking manually.</p>
          `,
          closingLine: 'No rush — the candidates are still there until you decide.',
        }),
      });

      logger.info({ sessionId }, 'Match session expired without full swipe-through, host notified');
    });
  }
)

const expireDebateRoom = inngest.createFunction(
  { id: 'expire-debate-room' },
  { event: 'app/debate-room.expire' },
  async ({ event, step }) => {
    const { roomId, expiresAt } = event.data;
    await step.sleepUntil('wait-until-room-expiry', new Date(expiresAt));

    await step.run('mark-expired-if-still-active', async () => {
      const room = await DebateRoom.findOneAndUpdate(
        { _id: roomId, status: 'active' },
        { $set: { status: 'expired' } },
        { new: true }
      );
      if (!room) return;

      logger.info({ roomId, messageCount: room.messages.length }, 'Debate room closed after 24h window');
    });
  }
)

const closeSeatAuction = inngest.createFunction(
  { id: 'close-seat-auction' },
  { event: 'app/seat-auction.expire' },
  async ({ event, step }) => {
    const { auctionId, closesAt } = event.data;
    await step.sleepUntil('wait-until-auction-close', new Date(closesAt));

    const outcome = await step.run('pick-winner-and-close', async () => {
      const auction = await SeatAuction.findOneAndUpdate(
        { _id: auctionId, status: 'active' },
        { $set: { status: 'closed' } },
        { new: true }
      );
      if (!auction) return null;

      const show = await Show.findById(auction.show);
      if (show?.auctionSeat === auction.seatId) {
        show.auctionSeat = null;
        await show.save();
      }

      const allBidderIds = auction.bids.map(bid => bid.userId);
      const seatId = auction.seatId;
      const showId = auction.show.toString();

      if (auction.bids.length === 0) {
        await releaseSeatsAndNotifyWaitlist(auction.show, [seatId]);
        logger.info({ auctionId }, 'Seat auction closed with zero bids, seat released to normal sale');
        return { seatId, showId, allBidderIds, winningUserId: null, winningAmount: null };
      }

      const winningBid = auction.bids.reduce((best, bid) => (bid.amount > best.amount ? bid : best));

      const { booking, session } = await runBookingCheckout({
        userId: winningBid.userId,
        showId,
        selectedSeats: [seatId],
        skipSeatLock: true,
        extraBookingFields: { amount: winningBid.amount, originalAmount: winningBid.amount },
        onSeatRollback: seats => releaseSeatsAndNotifyWaitlist(auction.show, seats),
        origin: process.env.CLIENT_URL,
      });

      auction.winningBid = { userId: winningBid.userId, amount: winningBid.amount };
      auction.winningBookingId = booking._id;
      await auction.save();

      logger.info({ auctionId, winnerId: winningBid.userId, amount: winningBid.amount, bookingId: booking._id.toString() }, 'Seat auction closed, winning bid converted to booking');
      return {
        seatId, showId, allBidderIds,
        winningUserId: winningBid.userId, winningAmount: winningBid.amount,
        paymentLink: session?.url || null,
      };
    });

    if (!outcome) return;

    if (outcome.winningUserId) {
      await step.run('notify-winner', async () => {
        const { winningUserId, winningAmount, seatId, showId, paymentLink } = outcome;
        const [user, show] = await Promise.all([
          User.findById(winningUserId),
          Show.findById(showId).populate('movie'),
        ]);
        if (!user) return;
        const movieTitle = show?.movie?.title || 'the show';

        await sendEmail({
          to: user.email,
          subject: `You won the seat auction for "${movieTitle}"!`,
          body: renderEmail({
            greetingName: user.name,
            bodyHtml: `
              <p>Congratulations, your bid of ${highlight(`$${winningAmount}`)} won the silent auction for seat ${highlight(seatId)}
                 at ${highlight(`"${movieTitle}"`)}.</p>
              ${paymentLink ? `<p><a href="${paymentLink}">Complete your payment</a> to confirm your seat.</p>` : '<p>Your seat has been confirmed.</p>'}
            `,
            closingLine: 'See you at the show!',
          }),
        });
      });
    }

    await step.run('notify-losing-bidders', async () => {
      const { showId, seatId, allBidderIds, winningUserId } = outcome;
      const losingUserIds = [...new Set(allBidderIds.filter(userId => userId !== winningUserId))];
      if (losingUserIds.length === 0) return;

      const [users, show] = await Promise.all([
        User.find({ _id: { $in: losingUserIds } }).select('name email'),
        Show.findById(showId).populate('movie'),
      ]);
      const movieTitle = show?.movie?.title || 'the show';

      await Promise.allSettled(users.map(user => sendEmail({
        to: user.email,
        subject: `The seat auction for "${movieTitle}" has closed`,
        body: renderEmail({
          greetingName: user.name,
          bodyHtml: `
            <p>The silent auction for seat ${highlight(seatId)} at ${highlight(`"${movieTitle}"`)} has closed.</p>
            <p>Another bidder won this round — you have not been charged.</p>
          `,
          closingLine: 'Thanks for bidding, and we hope to see you at the show!',
        }),
      })));
    });
  }
)

const sendWaitlistOffer = inngest.createFunction(
  { id: 'send-waitlist-offer' },
  { event: 'app/waitlist.offer' },
  async ({ event, step }) => {
    const { waitlistEntryId, showId, seat, offerExpiresAt } = event.data;

    await step.run('send-claim-email', async () => {
      const entry = await Waitlist.findById(waitlistEntryId);
      if (!entry || entry.status !== 'offered') return; 

      const [user, show] = await Promise.all([
        User.findById(entry.userId),
        Show.findById(showId).populate('movie').populate(SCREEN_WITH_THEATER),
      ]);
      if (!user || !show) return;

      const { date: showDate, time: showTime } = formatInZone(show.showDateTime, show.screen?.theater?.timezone);
      const claimUrl = `${process.env.CLIENT_URL}/waitlist/${entry._id}/claim`;
      const movieTitle = isMysteryRevealed(show, { isPaid: false }) ? show.movie.title : 'Mystery Movie';

      await sendEmail({
        to: user.email,
        subject: `A seat opened up for "${movieTitle}"!`,
        body: renderEmail({
          greetingName: user.name,
          bodyHtml: `
            <p>Good news, a seat (${highlight(seat)}) just became available for
               ${highlight(`"${movieTitle}"`)} on <strong>${showDate}</strong> at <strong>${showTime}</strong>.</p>
            <p>This offer is reserved for you for the next ${CLAIM_WINDOW_MINUTES} minutes only.</p>
            <p><a href="${claimUrl}">Click here to claim your seat</a> before the offer expires.</p>
          `,
          closingLine: 'First come, first served — claim fast!',
        }),
      });
    });

    await step.sleepUntil('wait-until-offer-expiry', new Date(offerExpiresAt));

    await step.run('expire-offer-if-unclaimed', async () => {
      const entry = await Waitlist.findOneAndUpdate(
        { _id: waitlistEntryId, status: 'offered' },
        { $set: { status: 'expired' } },
        { new: true }
      );
      if (!entry) return;

      await releaseSeatsAtomic(entry.showId, [entry.offeredSeat]);
      await offerSeatsToWaitlist(entry.showId, [entry.offeredSeat]);

      logger.info({ waitlistEntryId, showId: entry.showId, seat: entry.offeredSeat }, 'Waitlist offer expired, cycling to next entry');
    });
  }
)

const sendGiftTicketEmail = inngest.createFunction(
  { id: 'send-gift-ticket-email' },
  { event: 'app/gift-ticket.sent' },
  async ({ event }) => {
    const { groupBookingId, recipientEmail, claimUrl, purchaserId, expiresAt } = event.data;

    const group = await GroupBooking.findById(groupBookingId).populate({
      path: 'show',
      populate: [{ path: 'movie' }, SCREEN_WITH_THEATER],
    });
    if (!group) return;

    const purchaser = await User.findById(purchaserId);
    const movieTitle = isMysteryRevealed(group.show, { isPaid: false }) ? group.show?.movie?.title : 'Mystery Movie';
    const { date: showDate, time: showTime } = formatInZone(group.show.showDateTime, group.show?.screen?.theater?.timezone);

    await sendEmail({
      to: recipientEmail,
      subject: `${purchaser?.name || 'Someone'} gifted you a movie ticket!`,
      body: renderEmail({
        greetingName: 'there',
        bodyHtml: `
          <p>${highlight(purchaser?.name || 'A friend')} gifted you a ticket to ${highlight(`"${movieTitle}"`)}
             on <strong>${showDate}</strong> at <strong>${showTime}</strong>.</p>
          ${group.organizerNote ? `<p><em>"${group.organizerNote}"</em></p>` : ''}
          <p><a href="${claimUrl}">Claim your seat</a> and pick your preferred spot in the seat map — it's on us.</p>
          <p>This gift is available until ${new Date(expiresAt).toDateString()}, after which the seat is released.</p>
        `,
        closingLine: 'Enjoy the movie! 🍿',
      }),
    });

    logger.info({ groupBookingId }, 'Gift ticket claim link emailed');
  }
)

const sendUsualCrewInvitations = inngest.createFunction(
  { id: 'send-usual-crew-group-invitations' },
  { event: 'app/group-booking.invite' },
  async ({ event }) => {
    const { groupBookingId, inviteeUserIds, claimUrl } = event.data;
    const group = await GroupBooking.findById(groupBookingId).populate({
      path: 'show',
      populate: [{ path: 'movie' }, SCREEN_WITH_THEATER],
    });
    if (!group || group.status !== 'active' || !group.show) return;

    const allowedIds = new Set(group.invitedUserIds);
    const selectedIds = [...new Set(inviteeUserIds.filter(userId => allowedIds.has(userId)))];
    if (selectedIds.length === 0) return;

    const [organizer, invitees] = await Promise.all([
      User.findById(group.organizerId).select('name'),
      User.find({ _id: { $in: selectedIds } }).select('name email'),
    ]);
    const movieTitle = isMysteryRevealed(group.show, { isPaid: false })
      ? group.show?.movie?.title
      : 'Mystery Movie';
    const { date: showDate, time: showTime } = formatInZone(
      group.show?.showDateTime,
      group.show?.screen?.theater?.timezone
    );

    const results = await Promise.allSettled(invitees.map(invitee => sendEmail({
      to: invitee.email,
      subject: `${organizer?.name || 'A friend'} invited you to "${movieTitle}"`,
      body: renderEmail({
        greetingName: invitee.name,
        bodyHtml: `
          <p>${highlight(organizer?.name || 'A friend')} invited you to watch ${highlight(`"${movieTitle}"`)}
             on <strong>${showDate}</strong> at <strong>${showTime}</strong>
             at ${highlight(group.show?.screen?.theater?.name || 'the theater')}.</p>
          <p>Claim a seat in the group booking and complete your own checkout.</p>
          <p><a href="${claimUrl}">Choose and claim your seat</a></p>
        `,
        closingLine: 'See you at the movies! 🍿',
      }),
    })));
    const failed = results.filter(result => result.status === 'rejected');
    failed.forEach((result, index) => logger.error({
      err: result.reason,
      groupBookingId,
      inviteeId: invitees[index]?._id,
    }, 'Failed to send a usual-crew invitation'));
    logger.info({
      groupBookingId,
      invitedCount: invitees.length,
      failedCount: failed.length,
    }, 'Usual-crew group invitations processed');
  }
)

const notifyScreeningRequestApproved = inngest.createFunction(
  { id: 'notify-screening-request-approved' },
  { event: 'app/community-screening.approved' },
  async ({ event }) => {
    const { requestId, showId } = event.data;

    const request = await CommunityScreeningRequest.findById(requestId);
    if (!request) return;

    const requester = await User.findById(request.requesterId);
    if (!requester) return;

    const show = await Show.findById(showId).populate(SCREEN_WITH_THEATER);
    if (!show) return;

    const { date: showDate, time: showTime } = formatInZone(show.showDateTime, show.screen?.theater?.timezone);
    const manageUrl = `${process.env.CLIENT_URL}/community/my-requests`;

    await sendEmail({
      to: requester.email,
      subject: `Your screening request for "${request.filmTitle}" was approved!`,
      body: renderEmail({
        greetingName: requester.name,
        bodyHtml: `
          <p>Great news — your screening request for ${highlight(`"${request.filmTitle}"`)} was approved and is now
             a real, bookable show on <strong>${showDate}</strong> at <strong>${showTime}</strong>
             at ${highlight(show.screen?.theater?.name || 'the theater')}.</p>
          <p>Your revenue split is ${highlight(`${show.revenueSplitPercent}%`)} of ticket sales for this show.</p>
          <p>Share the word — bookings open immediately in the normal MovieTix browse flow.</p>
          <p><a href="${manageUrl}">View your requests</a></p>
        `,
        closingLine: 'Break a leg! 🎬',
      }),
    });

    logger.info({ requestId, showId }, 'Screening request approval emailed to host');
  }
)

const notifyScreeningRequestRejected = inngest.createFunction(
  { id: 'notify-screening-request-rejected' },
  { event: 'app/community-screening.rejected' },
  async ({ event }) => {
    const { requestId } = event.data;

    const request = await CommunityScreeningRequest.findById(requestId);
    if (!request) return;

    const requester = await User.findById(request.requesterId);
    if (!requester) return;

    await sendEmail({
      to: requester.email,
      subject: `Update on your screening request for "${request.filmTitle}"`,
      body: renderEmail({
        greetingName: requester.name,
        bodyHtml: `
          <p>Your screening request for ${highlight(`"${request.filmTitle}"`)} was not approved this time.</p>
          ${request.rejectionReason ? `<p>Reason: <em>${request.rejectionReason}</em></p>` : ''}
          <p>Feel free to browse other open slots and submit another request.</p>
        `,
        closingLine: 'Thanks for your interest in screening with us.',
      }),
    });

    logger.info({ requestId }, 'Screening request rejection emailed to host');
  }
)

const sendDirectTicketTransferEmail = inngest.createFunction(
  { id: 'send-direct-ticket-transfer-email' },
  { event: 'app/ticket-transfer.direct-sent' },
  async ({ event }) => {
    const { transferId } = event.data;

    const transfer = await TicketTransfer.findById(transferId).populate({
      path: 'show',
      populate: [{ path: 'movie' }, SCREEN_WITH_THEATER],
    });
    if (!transfer || transfer.status !== 'pending') return;

    const seller = await User.findById(transfer.sellerId);
    const movieTitle = isMysteryRevealed(transfer.show, { isPaid: true }) ? transfer.show?.movie?.title : 'Mystery Movie';
    const { date: showDate, time: showTime } = formatInZone(transfer.show.showDateTime, transfer.show?.screen?.theater?.timezone);
    const claimUrl = `${process.env.CLIENT_URL}/ticket-transfer/${transfer._id}/claim`;

    await sendEmail({
      to: transfer.recipientEmail,
      subject: `${seller?.name || 'Someone'} transferred you a movie ticket!`,
      body: renderEmail({
        greetingName: 'there',
        bodyHtml: `
          <p>${highlight(seller?.name || 'A friend')} transferred their ticket for ${highlight(`"${movieTitle}"`)}
             on <strong>${showDate}</strong> at <strong>${showTime}</strong> to you.</p>
          <p><a href="${claimUrl}">Claim the ticket</a> to make it yours — the original owner's ticket has already been invalidated.</p>
        `,
        closingLine: 'Enjoy the movie! 🍿',
      }),
    });

    logger.info({ transferId }, 'Direct ticket transfer claim link emailed');
  }
)

const notifyResaleCompleted = inngest.createFunction(
  { id: 'notify-resale-completed' },
  { event: 'app/ticket-transfer.resale-completed' },
  async ({ event }) => {
    const { transferId, payoutGiftCardCode } = event.data;

    const transfer = await TicketTransfer.findById(transferId).populate({
      path: 'show',
      populate: [{ path: 'movie' }, SCREEN_WITH_THEATER],
    });
    if (!transfer) return;

    const seller = await User.findById(transfer.sellerId);
    if (!seller) return;

    const movieTitle = isMysteryRevealed(transfer.show, { isPaid: true }) ? transfer.show?.movie?.title : 'Mystery Movie';

    await sendEmail({
      to: seller.email,
      subject: `Your ticket for "${movieTitle}" sold!`,
      body: renderEmail({
        greetingName: seller.name,
        bodyHtml: `
          <p>Good news — your listed ticket for ${highlight(`"${movieTitle}"`)} was just claimed by another user.</p>
          <p>You've been paid out ${highlight(`${process.env.VITE_CURRENCY || '$'}${transfer.resalePrice}`)} as account credit
             (code ${highlight(payoutGiftCardCode)}), usable at your next checkout.</p>
        `,
        closingLine: 'Thanks for using MovieTix!',
      }),
    });

    logger.info({ transferId }, 'Seller notified of completed resale');
  }
)

const sendGiftCardEmail = inngest.createFunction(
  { id: 'send-gift-card-email' },
  { event: 'app/gift-card.purchased' },
  async ({ event }) => {
    const { giftCardId } = event.data;

    const giftCard = await GiftCard.findById(giftCardId);
    if (!giftCard) return;

    const purchaser = await User.findById(giftCard.purchaserId);
    const currency = process.env.VITE_CURRENCY || '$';
    const redeemUrl = `${process.env.CLIENT_URL}/gift-card/redeem?code=${giftCard.code}`;

    await sendEmail({
      to: giftCard.recipientEmail,
      subject: `${purchaser?.name || 'Someone'} sent you a MovieTix gift card!`,
      body: renderEmail({
        greetingName: 'there',
        bodyHtml: `
          <p>${highlight(purchaser?.name || 'A friend')} sent you a MovieTix gift card worth ${highlight(`${currency}${giftCard.initialBalance}`)}.</p>
          ${giftCard.message ? `<p><em>"${giftCard.message}"</em></p>` : ''}
          <p>Your redemption code: ${highlight(giftCard.code)}</p>
          <p><a href="${redeemUrl}">Redeem it</a> as account credit at checkout on your next booking. Valid until ${giftCard.expiryDate.toDateString()}.</p>
        `,
        closingLine: 'Enjoy the movie! 🍿',
      }),
    });

    logger.info({ giftCardId }, 'Gift card delivery email sent');
  }
)

const sendBookingConfirmationEmail = inngest.createFunction(
  { id: 'send-booking-confirmation-email' },
  { event: 'app/show.booked' },
  async ({ event }) => {
    const { bookingId } = event.data;

    const booking = await Booking.findById(bookingId).populate({
      path: "show",
      populate: [
        { path: "movie", model: "Movie" },
        SCREEN_WITH_THEATER,
      ]
    }).populate("user");

    const revealed = isMysteryRevealed(booking.show, { isPaid: booking.isPaid });
    const movieTitle = revealed ? booking.show.movie.title : 'Mystery Movie';
    const mysteryNote = !revealed
      ? `<p>${highlight('This is a Mystery Movie booking')} — the title will be revealed at the theater.</p>`
      : '';

    const icsContent = buildBookingIcs({
      movieTitle,
      runtimeMinutes: revealed ? booking.show.movie.runtime : null,
      showDateTime: booking.show.showDateTime,
      theater: booking.show.screen?.theater,
      bookingId: booking._id.toString(),
    });

    const { date: showDate, time: showTime } = formatInZone(booking.show.showDateTime, booking.show.screen?.theater?.timezone);

    const hasSnacks = booking.snacks.length > 0;
    const attachments = [{
      filename: `${movieTitle.replace(/[^a-z0-9]/gi, '_')}.ics`,
      content: icsContent,
      contentType: 'text/calendar',
    }];

    if (hasSnacks) {
      const qrPng = await buildPickupQrPng(booking._id.toString(), booking.ticketNonce);
      attachments.push({
        filename: 'concession-pickup-qr.png',
        content: qrPng,
        contentType: 'image/png',
        cid: 'pickup-qr',
      });
    }

    const snacksHtml = hasSnacks ? `
          <p><strong>Concessions pre-ordered:</strong><br>
            ${booking.snacks.map(s => `${s.quantity} &times; ${s.name}`).join('<br>')}
          </p>
          <p>Show this QR code at the concession counter to pick up your order:</p>
          <p><img src="cid:pickup-qr" alt="Concession pickup QR code" width="200" height="200"></p>
        ` : '';

    let walletHtml = '';
    try {
      const saveUrl = await buildGoogleWalletSaveUrlForBooking(booking);
      if (saveUrl) {
        walletHtml = `<p><a href="${saveUrl}" style="display:inline-block;background:#000;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;">Add to Google Wallet</a></p>`;
      }
    } catch (walletError) {
      logger.error({ err: walletError, bookingId }, 'Failed to build Google Wallet link for confirmation email (non-critical)');
    }

    await sendEmail({
      to: booking.user.email,
      subject: `Payment Confirmation: "${movieTitle}" booked!`,
      body: renderEmail({
        greetingName: booking.user.name,
        bodyHtml: `
          <p>Your booking for ${highlight(`"${movieTitle}"`)} is confirmed.</p>
          ${mysteryNote}
          <p>
            <strong>Date:</strong> ${showDate}<br>
            <strong>Time:</strong> ${showTime}
          </p>
          <p>An "Add to Calendar" invite (.ics) is attached to this email.</p>
          ${walletHtml}
          ${snacksHtml}
        `,
        closingLine: 'Thanks for booking with us! 🍿',
      }),
      attachments,
    })
  }
)


const LEAVE_NOW_BUFFER_MINUTES = 15;
const FALLBACK_MINUTES_BEFORE_SHOW = 45;
const theaterNameOrFallback = (show) => show.screen?.theater?.name || 'the theater';

const scheduleLeaveNowReminder = inngest.createFunction(
  { id: 'schedule-leave-now-reminder' },
  { event: 'app/leave-now-reminder.optin' },
  async ({ event, step }) => {
    const { bookingId, originLat, originLng } = event.data;

    const { leaveAt, usedFallback } = await step.run('compute-leave-time', async () => {
      const booking = await Booking.findById(bookingId);
      if (!booking || !booking.leaveNowReminderOptedIn) return { leaveAt: null };

      const show = await Show.findById(booking.show).populate(SCREEN_WITH_THEATER);
      const theater = show?.screen?.theater;
      if (!show || !theater?.geolocation) return { leaveAt: null };

      const travelMinutes = await estimateTravelMinutes({
        originLat, originLng,
        destLat: theater.geolocation.lat, destLng: theater.geolocation.lng,
      });

      const offsetMinutes = travelMinutes !== null
        ? travelMinutes + LEAVE_NOW_BUFFER_MINUTES
        : FALLBACK_MINUTES_BEFORE_SHOW;

      const computedLeaveAt = new Date(show.showDateTime.getTime() - offsetMinutes * 60 * 1000);

      await Booking.updateOne({ _id: bookingId }, { $set: { leaveNowReminderScheduledAt: computedLeaveAt } });

      return { leaveAt: computedLeaveAt, usedFallback: travelMinutes === null };
    });

    if (!leaveAt || leaveAt.getTime() <= Date.now()) {
      logger.info({ bookingId }, 'Leave-now reminder skipped (already past leave time or booking no longer eligible)');
      return;
    }

    await step.sleepUntil('wait-until-leave-time', leaveAt);

    await step.run('send-leave-now-email', async () => {
      const booking = await Booking.findById(bookingId);
      if (!booking || !booking.isPaid || booking.status !== 'confirmed' || !booking.leaveNowReminderOptedIn) return;

      const show = await Show.findById(booking.show).populate('movie').populate(SCREEN_WITH_THEATER);
      const user = await User.findById(booking.user);
      if (!show || !user) return;

      const { date: showDate, time: showTime } = formatInZone(show.showDateTime, show.screen?.theater?.timezone);
      const movieTitle = isMysteryRevealed(show, { isPaid: true }) ? show.movie.title : 'Mystery Movie';

      await sendEmail({
        to: user.email,
        subject: `Time to leave for "${movieTitle}"!`,
        body: renderEmail({
          greetingName: user.name,
          bodyHtml: `
            <p>${highlight("It's time to head out")} for ${highlight(`"${movieTitle}"`)} at
               <strong>${showDate}</strong>, <strong>${showTime}</strong>, based on current traffic
               to ${theaterNameOrFallback(show)}.</p>
            <p>This is a best-effort estimate from current traffic conditions at the time it was calculated —
               it doesn't account for changes between now and when you actually leave, so build in a little
               extra cushion if you can.</p>
          `,
          closingLine: 'Drive safe! 🍿',
        }),
      });

      await Booking.updateOne({ _id: bookingId }, { $set: { leaveNowReminderSent: true } });
      logger.info({ bookingId, usedFallback }, 'Leave-now reminder sent');
    });
  }
)

const sendShowReminders = inngest.createFunction(
  {id: 'send-show-reminders'},
  {cron: '0 */8 * * *'},
  async ({ step }) => {
    const now = new Date();
    const in8Hours = new Date(now.getTime() + 8 * 60 * 60 * 1000);
    const windowStart = new Date(in8Hours.getTime() - 10 * 60 * 1000);

    const reminderTasks = await step.run('prepare-reminder-tasks', async () => {
      const shows = await Show.find({
        showDateTime: {$gte: windowStart, $lte: in8Hours},
      }).populate('movie').populate(SCREEN_WITH_THEATER);

      const tasks = [];

      for(const show of shows){
        if(!show.movie || !show.occupiedSeats)
            continue;

        const userIds = [...new Set(Object.values(show.occupiedSeats))]
        if(userIds.length === 0)
            continue;

        const users = await User.find({_id: {$in: userIds}}).select('name email');

        for(const user of users){
          tasks.push({
            userEmail: user.email,
            userName: user.name,
            movieTitle: show.movie.title,
            showTime: show.showDateTime,
            theaterTimezone: show.screen?.theater?.timezone,
          })
        }
      }
      return tasks;
    })

    if(reminderTasks.length === 0) {
      return {sent: 0 , message: 'No reminders to send'};
    }

    const results = await step.run('send-all-reminders', async () => {
      return await Promise.allSettled(
        reminderTasks.map(task => {
          const { date: showDate, time: showTime } = formatInZone(task.showTime, task.theaterTimezone);
          return sendEmail({
            to: task.userEmail,
            subject: `Reminder: Your movie "${task.movieTitle}"  starts soon!`,
            body: renderEmail({
              greetingName: task.userName,
              bodyHtml: `
                <p>This is a quick reminder that your movie ${highlight(`"${task.movieTitle}"`)} is scheduled for
                  <strong>${showDate}</strong> at <strong>${showTime}</strong>.</p>
                <p>It starts in approximately <strong>8 hours</strong> — make sure you're ready!</p>
              `,
            }),
          });
        })
      )
    })

    const sent = results.filter(r => r.status === 'fulfilled').length;
    const failed = results.length - sent;

    if (failed > 0) {
      logger.warn({ sent, failed }, 'Some show reminder emails failed to send');
    } else {
      logger.info({ sent }, 'Show reminder emails sent');
    }

    return {
      sent,
      failed,
      message: `Sent ${sent} reminders, ${failed} failed`
    }
  }
)


const sendNewShowNotification = inngest.createFunction(
  { id: 'send-new-show-notification' },
  { event: 'app/show.added' },
  async ({ event }) => {
    const { movieId, movieTitle } = event.data;

    const follows = await Follow.find({ movie: movieId });
    if (follows.length === 0) {
      return { message: 'No followers to notify' };
    }

    const users = await User.find({ _id: { $in: follows.map(f => f.user) } });

    for(const user of users) {
      await sendEmail({
        to: user.email,
        subject: `New Show Added: "${movieTitle}"`,
        body: renderEmail({
          greetingName: user.name,
          bodyHtml: `
            <p>We are excited to inform you that a new show for the movie ${highlight(`"${movieTitle}"`)} you're following has been added!</p>
            <p>Check it out now and book your tickets!</p>
          `,
          closingLine: 'Thanks for being a part of our community!',
        }),
      })
    }

    return { message: `Notification sent to ${users.length} follower(s)` }
  }
)

const PRICE_WATCH_CHECK_CRON = '*/30 * * * *';
const PRICE_WATCH_RENOTIFY_HOURS = 24;

const sendPriceDropAlerts = inngest.createFunction(
  { id: 'send-price-drop-alerts' },
  { cron: PRICE_WATCH_CHECK_CRON },
  async ({ step }) => {
    const clearedForShowStart = await step.run('clear-watches-for-started-shows', async () => {
      const startedShowIds = await Show.distinct('_id', { showDateTime: { $lte: new Date() } });
      const result = await PriceWatch.updateMany(
        { status: 'active', show: { $in: startedShowIds.map(id => id.toString()) } },
        { $set: { status: 'cleared' } }
      );
      return result.modifiedCount;
    });

    const alertTasks = await step.run('find-price-drops', async () => {
      const watches = await PriceWatch.find({ status: 'active' });
      if (watches.length === 0) return [];

      const shows = await Show.find({ _id: { $in: watches.map(w => w.show) }, isCancelled: { $ne: true } })
        .populate('movie')
        .populate(SCREEN_WITH_THEATER);
      const showById = new Map(shows.map(s => [s._id.toString(), s]));

      const tasks = [];
      for (const watch of watches) {
        const show = showById.get(watch.show);
        if (!show) continue; 

        const { theaterId, timezone } = resolveTheaterContext(show);
        const currentPrice = await getComputedPriceForShow(show, theaterId, timezone);

        const droppedBelowBaseline = currentPrice < watch.priceAtWatchTime;
        const droppedFurtherSinceLastNotify = watch.lastNotifiedPrice === null || currentPrice < watch.lastNotifiedPrice;
        const debounceElapsed = !watch.lastNotifiedAt
          || (Date.now() - watch.lastNotifiedAt.getTime()) >= PRICE_WATCH_RENOTIFY_HOURS * 60 * 60 * 1000;

        if (droppedBelowBaseline && droppedFurtherSinceLastNotify && debounceElapsed) {
          tasks.push({ watchId: watch._id.toString(), userId: watch.user, show, currentPrice, priceAtWatchTime: watch.priceAtWatchTime });
        }
      }
      return tasks;
    });

    if (alertTasks.length === 0) {
      return { sent: 0, clearedForShowStart, message: 'No price drops to notify' };
    }

    const results = await step.run('send-price-drop-emails', async () => {
      const userIds = [...new Set(alertTasks.map(t => t.userId))];
      const users = await User.find({ _id: { $in: userIds } }).select('name email');
      const userById = new Map(users.map(u => [u._id, u]));

      return Promise.allSettled(alertTasks.map(async (task) => {
        const user = userById.get(task.userId);
        if (!user) return;

        const revealed = isMysteryRevealed(task.show, { isPaid: false });
        const movieTitle = revealed ? task.show.movie.title : 'Mystery Movie';
        const { date: showDate, time: showTime } = formatInZone(task.show.showDateTime, task.show.screen?.theater?.timezone);
        const seatUrl = `${process.env.CLIENT_URL}/movies/${task.show.movie._id}/${task.show.showDateTime.toISOString().split('T')[0]}`;

        await sendEmail({
          to: user.email,
          subject: `Price drop: "${movieTitle}" is now cheaper!`,
          body: renderEmail({
            greetingName: user.name,
            bodyHtml: `
              <p>Good news — the price for ${highlight(`"${movieTitle}"`)} on <strong>${showDate}</strong> at <strong>${showTime}</strong>
                 just dropped to ${highlight(`$${task.currentPrice}`)} (was $${task.priceAtWatchTime} when you started watching).</p>
              <p><a href="${seatUrl}">Book now</a> before it changes again.</p>
            `,
            closingLine: "We'll keep watching in case it drops further.",
          }),
        });

        await PriceWatch.updateOne(
          { _id: task.watchId },
          { $set: { lastNotifiedPrice: task.currentPrice, lastNotifiedAt: new Date() } }
        );
      }));
    });

    const sent = results.filter(r => r.status === 'fulfilled').length;
    const failed = results.length - sent;

    if (failed > 0) {
      logger.warn({ sent, failed }, 'Some price-drop alert emails failed to send');
    } else {
      logger.info({ sent, clearedForShowStart }, 'Price-drop alerts sent');
    }

    return { sent, failed, clearedForShowStart };
  }
)

const POST_CREDITS_CHECK_CRON = '*/10 * * * *';
const POST_CREDITS_WINDOW_MINUTES = 10;

const sendPostCreditsAlerts = inngest.createFunction(
  { id: 'send-post-credits-alerts' },
  { cron: POST_CREDITS_CHECK_CRON },
  async ({ step }) => {
    const now = new Date();
    const windowStart = new Date(now.getTime() - POST_CREDITS_WINDOW_MINUTES * 60 * 1000);

    const alertTasks = await step.run('prepare-post-credits-tasks', async () => {
      const candidateShows = await Show.find({
        showDateTime: { $gte: new Date(now.getTime() - 6 * 60 * 60 * 1000), $lte: now },
        isCancelled: { $ne: true },
      }).populate('movie').populate(SCREEN_WITH_THEATER);

      const dueShowIds = [];
      for (const show of candidateShows) {
        if (!show.movie?.hasPostCreditsScene || !Number.isFinite(show.movie.runtime) || show.movie.runtime <= 0) {
          continue;
        }
        const creditsAt = new Date(show.showDateTime.getTime() + show.movie.runtime * 60 * 1000);
        if (creditsAt >= windowStart && creditsAt <= now) {
          dueShowIds.push(show);
        }
      }
      if (dueShowIds.length === 0) return [];

      const bookings = await Booking.find({
        show: { $in: dueShowIds.map(s => s._id.toString()) },
        isPaid: true,
        postCreditsAlertSent: false,
      });
      const showById = new Map(dueShowIds.map(s => [s._id.toString(), s]));

      return bookings.map(booking => ({
        bookingId: booking._id.toString(),
        userId: booking.user,
        show: showById.get(booking.show),
      }));
    });

    if (alertTasks.length === 0) {
      return { sent: 0, message: 'No post-credits alerts due' };
    }

    const results = await step.run('send-post-credits-emails', async () => {
      const userIds = [...new Set(alertTasks.map(t => t.userId))];
      const users = await User.find({ _id: { $in: userIds } }).select('name email');
      const userById = new Map(users.map(u => [u._id, u]));

      return Promise.allSettled(alertTasks.map(async (task) => {
        const user = userById.get(task.userId);
        if (!user) return;

        const revealed = isMysteryRevealed(task.show, { isPaid: true });
        const movieTitle = revealed ? task.show.movie.title : 'Mystery Movie';

        await sendEmail({
          to: user.email,
          subject: `Don't leave yet — "${movieTitle}" has a scene after the credits!`,
          body: renderEmail({
            greetingName: user.name,
            bodyHtml: `
              <p>${highlight('Heads up')} — ${highlight(`"${movieTitle}"`)} has a scene after the credits. Stick around!</p>
            `,
            closingLine: 'Enjoy the rest of the show! 🍿',
          }),
        });

        await Booking.updateOne({ _id: task.bookingId }, { $set: { postCreditsAlertSent: true } });
      }));
    });

    const sent = results.filter(r => r.status === 'fulfilled').length;
    const failed = results.length - sent;

    if (failed > 0) {
      logger.warn({ sent, failed }, 'Some post-credits alert emails failed to send');
    } else {
      logger.info({ sent }, 'Post-credits alerts sent');
    }

    return { sent, failed };
  }
)

const FLASH_SEATS_CHECK_CRON = '*/15 * * * *';

const scanFlashSeats = inngest.createFunction(
  { id: 'scan-flash-seats' },
  { cron: FLASH_SEATS_CHECK_CRON },
  async ({ step }) => {
    const now = new Date();

    const expiredCount = await step.run('expire-started-flash-rules', async () => {
      const startedShowIds = await Show.distinct('_id', { showDateTime: { $lte: now } });
      const result = await PricingRule.updateMany(
        { type: 'flash_seats', isActive: true, showId: { $in: startedShowIds.map(id => id.toString()) } },
        { $set: { isActive: false } }
      );
      return result.modifiedCount;
    });

    const createdCount = await step.run('create-flash-rules-for-qualifying-shows', async () => {
      const windowEnd = new Date(now.getTime() + FLASH_SEATS_WINDOW_HOURS * 60 * 60 * 1000);
      const candidateShows = await Show.find({
        showDateTime: { $gt: now, $lte: windowEnd },
        isCancelled: { $ne: true },
      }).populate(SCREEN_WITH_THEATER);

      const alreadyFlashed = await PricingRule.distinct('showId', {
        type: 'flash_seats',
        isActive: true,
        showId: { $in: candidateShows.map(s => s._id.toString()) },
      });
      const alreadyFlashedSet = new Set(alreadyFlashed);

      let created = 0;
      for (const show of candidateShows) {
        if (alreadyFlashedSet.has(show._id.toString()) || !qualifiesForFlashSeats(show, now)) continue;

        try {
          await PricingRule.create({
            name: `Flash Seats — ${show._id}`,
            type: 'flash_seats',
            adjustmentPercent: -FLASH_SEATS_DISCOUNT_PERCENT,
            theaterId: show.screen?.theater?._id ?? null,
            showId: show._id.toString(),
            source: 'system',
          });
          created += 1;
        } catch (error) {
          if (error.code !== 11000) throw error; 
        }
      }
      return created;
    });

    logger.info({ expiredCount, createdCount }, 'Flash Seats scan complete');
    return { expiredCount, createdCount };
  }
)

const processCinemaPassportStamps = inngest.createFunction(
  { id: 'process-cinema-passport-stamps' },
  { cron: '*/30 * * * *' },
  async ({ step }) => {
    const now = new Date();

    const dueBookings = await step.run('find-due-bookings', async () => {
      const finishedShowIds = await Show.distinct('_id', { showDateTime: { $lte: now } });
      if (finishedShowIds.length === 0) return [];

      const bookings = await Booking.find({
        show: { $in: finishedShowIds.map(id => id.toString()) },
        isPaid: true,
        status: { $nin: CANCELLED_STATUSES },
        passportStampProcessed: false,
      });

      return bookings.map(b => ({ bookingId: b._id.toString(), userId: b.user, showId: b.show }));
    });

    if (dueBookings.length === 0) {
      return { stamped: 0, message: 'No passport stamps due' };
    }

    const results = await step.run('stamp-passports-and-award-milestones', async () => {
      const showIds = [...new Set(dueBookings.map(b => b.showId))];
      const shows = await Show.find({ _id: { $in: showIds } }).populate(SCREEN_WITH_THEATER);
      const theaterByShowId = new Map(shows.map(s => [s._id.toString(), s.screen?.theater]));

      return Promise.allSettled(dueBookings.map(async (task) => {
        const theater = theaterByShowId.get(task.showId);
        if (!theater) {
          await Booking.updateOne({ _id: task.bookingId }, { $set: { passportStampProcessed: true } });
          return;
        }

        const passport = await CinemaPassport.findOneAndUpdate(
          { user: task.userId },
          { $setOnInsert: { user: task.userId } },
          { upsert: true, new: true }
        );

        const previousCount = passport.stamps.length;
        const alreadyStamped = passport.stamps.some(s => s.theater.toString() === theater._id.toString());

        if (!alreadyStamped) {
          passport.stamps.push({ theater: theater._id, firstVisitedAt: now });
        }

        const newCount = passport.stamps.length;
        const newlyReached = findNewlyReachedMilestones(previousCount, newCount, passport.milestonesReached);

        if (newlyReached.length > 0) {
          passport.milestonesReached.push(...newlyReached.map(m => m.theaterCount));
        }
        await passport.save();
        await Booking.updateOne({ _id: task.bookingId }, { $set: { passportStampProcessed: true } });

        if (newlyReached.length > 0) {
          const user = await User.findById(task.userId);
          if (user) {
            await PointsTransaction.create(
              newlyReached.map(m => ({ user: task.userId, delta: m.bonusPoints, reason: 'earned', booking: null }))
            );

            for (const milestone of newlyReached) {
              await sendEmail({
                to: user.email,
                subject: `Cinema Passport milestone unlocked: ${milestone.theaterCount} theaters!`,
                body: renderEmail({
                  greetingName: user.name,
                  bodyHtml: `
                    <p>You've now collected stamps from ${highlight(`${milestone.theaterCount} different theaters`)} in your Cinema Passport!</p>
                    <p>As a thank-you, ${highlight(`${milestone.bonusPoints} bonus loyalty points`)} have been added to your account.</p>
                  `,
                  closingLine: 'Keep exploring — new venues, new stamps!',
                }),
              });
            }
          }
        }
      }));
    });

    const stamped = results.filter(r => r.status === 'fulfilled').length;
    const failed = results.length - stamped;

    if (failed > 0) {
      logger.warn({ stamped, failed }, 'Some Cinema Passport stamps failed to process');
    } else {
      logger.info({ stamped }, 'Cinema Passport stamps processed');
    }

    return { stamped, failed };
  }
)

const WEATHER_CHECK_CRON = '0 */2 * * *';
const WEATHER_ADVISORY_WINDOW_HOURS = 48;

const flagWeatherAffectedBookings = inngest.createFunction(
  { id: 'flag-weather-affected-bookings' },
  { cron: WEATHER_CHECK_CRON },
  async ({ step }) => {
    const now = new Date();
    const windowEnd = new Date(now.getTime() + WEATHER_ADVISORY_WINDOW_HOURS * 60 * 60 * 1000);

    const { theaterById, bookingIdsByTheater } = await step.run('find-candidate-bookings', async () => {
      const shows = await Show.find({
        showDateTime: { $gt: now, $lte: windowEnd },
        isCancelled: { $ne: true },
      }).populate(SCREEN_WITH_THEATER);

      const theaterByShowId = new Map();
      const theaterById = new Map();
      for (const show of shows) {
        const theater = show.screen?.theater;
        if (!theater) continue;
        theaterByShowId.set(show._id.toString(), theater);
        theaterById.set(theater._id.toString(), { _id: theater._id.toString(), geolocation: theater.geolocation });
      }

      const bookings = await Booking.find({
        show: { $in: [...theaterByShowId.keys()] },
        isPaid: true,
        status: 'confirmed',
      }).select('_id show');

      const bookingIdsByTheater = new Map();
      for (const booking of bookings) {
        const theater = theaterByShowId.get(booking.show);
        if (!theater) continue;
        const key = theater._id.toString();
        if (!bookingIdsByTheater.has(key)) bookingIdsByTheater.set(key, []);
        bookingIdsByTheater.get(key).push(booking._id.toString());
      }

      return {
        theaterById: [...theaterById.entries()],
        bookingIdsByTheater: [...bookingIdsByTheater.entries()],
      };
    });

    if (theaterById.length === 0) {
      return { theatersChecked: 0, flagged: 0, unflagged: 0, message: 'No upcoming paid bookings in the advisory window' };
    }

    const advisoryResults = await step.run('check-weather-per-theater', async () => {
      const results = await Promise.allSettled(
        theaterById.map(async ([theaterId, theater]) => {
          const advisories = await getActiveSevereAdvisories(theater.geolocation || {});
          return { theaterId, advisories };
        })
      );
      return results
        .filter(r => r.status === 'fulfilled')
        .map(r => r.value);
    });

    const bookingIdsByTheaterMap = new Map(bookingIdsByTheater);
    const advisedTheaterIds = new Set();
    let flagged = 0;
    let unflagged = 0;

    for (const { theaterId, advisories } of advisoryResults) {
      const bookingIds = bookingIdsByTheaterMap.get(theaterId) || [];
      if (bookingIds.length === 0) continue;

      if (advisories.length > 0) {
        advisedTheaterIds.add(theaterId);
        const result = await step.run(`flag-bookings-${theaterId}`, async () => Booking.updateMany(
          { _id: { $in: bookingIds }, weatherRescheduleEligible: false },
          { $set: {
            weatherRescheduleEligible: true,
            weatherRescheduleFlaggedAt: new Date(),
            weatherRescheduleReason: advisories[0].event,
          } }
        ));
        flagged += result.modifiedCount;
      }
    }

    const staleTheaterIds = theaterById
      .map(([theaterId]) => theaterId)
      .filter(theaterId => !advisedTheaterIds.has(theaterId));
    const staleBookingIds = staleTheaterIds.flatMap(theaterId => bookingIdsByTheaterMap.get(theaterId) || []);

    if (staleBookingIds.length > 0) {
      const result = await step.run('unflag-cleared-bookings', async () => Booking.updateMany(
        { _id: { $in: staleBookingIds }, weatherRescheduleEligible: true },
        { $set: { weatherRescheduleEligible: false, weatherRescheduleReason: null } }
      ));
      unflagged = result.modifiedCount;
    }

    logger.info({ theatersChecked: theaterById.length, flagged, unflagged }, 'Weather advisory check complete');
    return { theatersChecked: theaterById.length, flagged, unflagged };
  }
);

const ANNIVERSARY_SUGGESTIONS_CRON = '0 3 * * *';
const ANNIVERSARY_QUARTER_DAYS = 90;
const ANNIVERSARY_MAX_LOOKBACK_YEARS = 25;

const generateAnniversarySuggestions = inngest.createFunction(
  { id: 'generate-anniversary-suggestions' },
  { cron: ANNIVERSARY_SUGGESTIONS_CRON },
  async ({ step }) => {
    const now = new Date();

    const qualifyingMovies = await step.run('find-qualifying-movies', async () => {
      const lo = new Date(now.getTime() - ANNIVERSARY_MAX_LOOKBACK_YEARS * 365 * 24 * 60 * 60 * 1000 - ANNIVERSARY_QUARTER_DAYS * 24 * 60 * 60 * 1000);
      const hi = new Date(now.getTime() - 5 * 365 * 24 * 60 * 60 * 1000 + ANNIVERSARY_QUARTER_DAYS * 24 * 60 * 60 * 1000);
      const loStr = lo.toISOString().split('T')[0];
      const hiStr = hi.toISOString().split('T')[0];

      const candidates = await Movie.find({ release_date: { $gte: loStr, $lte: hiStr } });

      const qualifying = [];
      for (const movie of candidates) {
        const match = findQualifyingAnniversary(movie.release_date, now, ANNIVERSARY_QUARTER_DAYS);
        if (match) qualifying.push({ movie, ...match });
      }
      return qualifying;
    });

    if (qualifyingMovies.length === 0) {
      return { theatersScanned: 0, created: 0 };
    }

    const created = await step.run('create-suggestions', async () => {
      const theaters = await Theater.find({ isActive: true });
      let createdCount = 0;

      for (const theater of theaters) {
        const theaterScreenIds = await getScreenIdsForTheater(theater._id);

        for (const { movie, anniversaryYear, anniversaryDate } of qualifyingMovies) {
          const { confidence, avgOccupancyPct, sampleSize } = await computeOccupancyConfidence({
            movieId: movie._id,
            theaterScreenIds,
          });

          const rationale = buildRationale({ sampleSize, avgOccupancyPct, voteAverage: movie.vote_average });
          const marketingCopy = buildMarketingCopy({ title: movie.title, anniversaryYear, tagline: movie.tagline });

          try {
            await AnniversarySuggestion.create({
              movieId: movie._id,
              theaterId: theater._id,
              anniversaryYear,
              anniversaryDate,
              confidence,
              rationale,
              marketingCopy,
              occupancySampleSize: sampleSize,
            });
            createdCount += 1;
          } catch (error) {
            if (error.code !== 11000) throw error;
          }
        }
      }

      return createdCount;
    });

    logger.info({ moviesChecked: qualifyingMovies.length, created }, 'Anniversary suggestions scan complete');
    return { moviesChecked: qualifyingMovies.length, created };
  }
);

export const functions = [syncUserCreation, syncUserDeletion, syncUserUpdation, releaseSeatsAndDeleteBooking , sendBookingConfirmationEmail , sendShowReminders , sendNewShowNotification, expireGroupBooking, sendWaitlistOffer, expireShowtimePoll, notifyShowtimePollClosed, expireMatchSession, expireDebateRoom, sendPriceDropAlerts, sendPostCreditsAlerts, scanFlashSeats, processCinemaPassportStamps, sendGiftCardEmail, sendGiftTicketEmail, sendUsualCrewInvitations, sendDirectTicketTransferEmail, notifyResaleCompleted, notifyScreeningRequestApproved, notifyScreeningRequestRejected, scheduleLeaveNowReminder, closeSeatAuction, flagWeatherAffectedBookings, generateAnniversarySuggestions];
