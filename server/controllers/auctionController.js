import mongoose from "mongoose";
import Show from "../models/Show.js";
import SeatAuction from "../models/SeatAuction.js";
import CommunityHost from "../models/CommunityHost.js";
import asyncHandler from "../utils/asyncHandler.js";
import AppError from "../utils/AppError.js";
import { inngest } from "../inngest/index.js";
import { recordAudit } from "../utils/auditLog.js";
import { assertScreenBelongsToTheater, SCREEN_WITH_THEATER } from "../utils/theaterScope.js";
import { buildSeatCapacityByRow, isSeatValidForScreen } from "../utils/seatId.js";
import { occupySeatsIfFree, releaseSeatsAndNotifyWaitlist } from "../utils/seatOperations.js";
import { getSeatReleaseStatus } from "../utils/seatReleases.js";

const MIN_AUCTION_WINDOW_MINUTES = 10;

const loadShowForAdmin = async (showId, adminContext) => {
    if (!mongoose.Types.ObjectId.isValid(showId)) {
        throw new AppError('Invalid showId', 400, 'INVALID_INPUT');
    }
    const show = await Show.findById(showId).populate(SCREEN_WITH_THEATER);
    if (!show || show.isCancelled) {
        throw new AppError('Show not found', 404, 'SHOW_NOT_FOUND');
    }
    assertScreenBelongsToTheater(show.screen, adminContext);
    return show;
};

export const openSeatAuction = asyncHandler(async (req, res) => {
    const { showId } = req.params;
    const { seatId, closesAt, charityId, charitySplitPercent } = req.body;

    if (!seatId || typeof seatId !== 'string') {
        throw new AppError('seatId is required', 400, 'INVALID_INPUT');
    }
    if (!closesAt) {
        throw new AppError('closesAt is required', 400, 'INVALID_INPUT');
    }
    const parsedClosesAt = new Date(closesAt);
    if (Number.isNaN(parsedClosesAt.getTime())) {
        throw new AppError('closesAt is not a valid date', 400, 'INVALID_INPUT');
    }
    if (parsedClosesAt.getTime() < Date.now() + MIN_AUCTION_WINDOW_MINUTES * 60 * 1000) {
        throw new AppError(`closesAt must be at least ${MIN_AUCTION_WINDOW_MINUTES} minutes from now`, 400, 'INVALID_INPUT');
    }
    if (charitySplitPercent !== undefined && charitySplitPercent !== null
        && (typeof charitySplitPercent !== 'number' || charitySplitPercent < 0 || charitySplitPercent > 100)) {
        throw new AppError('charitySplitPercent must be between 0 and 100', 400, 'INVALID_INPUT');
    }

    const show = await loadShowForAdmin(showId, req.adminContext);
    if (show.showDateTime.getTime() <= parsedClosesAt.getTime()) {
        throw new AppError('closesAt must be before the show starts', 400, 'INVALID_INPUT');
    }
    if (show.auctionSeat) {
        throw new AppError('This show already has an active seat auction', 409, 'AUCTION_ALREADY_ACTIVE');
    }

    const seatCapacityByRow = buildSeatCapacityByRow(show.screen);
    if (!isSeatValidForScreen(seatId, seatCapacityByRow)) {
        throw new AppError('Invalid seat for this screen', 400, 'INVALID_SEATS');
    }
    if (getSeatReleaseStatus(show).lockedSeats.includes(seatId)) {
        throw new AppError('This seat is reserved for a later ticket drop', 409, 'SEAT_NOT_RELEASED');
    }

    let charity = null;
    if (charityId) {
        if (!mongoose.Types.ObjectId.isValid(charityId)) {
            throw new AppError('Invalid charityId', 400, 'INVALID_INPUT');
        }
        charity = await CommunityHost.findById(charityId);
        if (!charity || !charity.eligible) {
            throw new AppError('Charity partner not found or not eligible', 404, 'CHARITY_NOT_FOUND');
        }
    }

    const lockedShow = await occupySeatsIfFree(show._id, [seatId], 'auction');
    if (!lockedShow) {
        throw new AppError('Selected seat is not available', 409, 'SEATS_UNAVAILABLE');
    }

    let auction;
    try {
        auction = await SeatAuction.create({
            show: show._id,
            seatId,
            closesAt: parsedClosesAt,
            charityId: charity?._id ?? null,
            charitySplitPercent: charity ? (charitySplitPercent ?? null) : null,
        });
    } catch (error) {
        await releaseSeatsAndNotifyWaitlist(show._id, [seatId]);
        if (error.code === 11000) {
            throw new AppError('This seat already has an active auction', 409, 'AUCTION_ALREADY_ACTIVE');
        }
        throw error;
    }

    show.auctionSeat = seatId;
    await show.save();

    await inngest.send({
        name: 'app/seat-auction.expire',
        data: { auctionId: auction._id.toString(), closesAt: parsedClosesAt.toISOString() },
    });

    await recordAudit({
        req, action: 'create', entityType: 'SeatAuction', entityId: auction._id,
        diff: { after: { show: show._id.toString(), seatId, closesAt: parsedClosesAt } },
    });

    req.log.info({ showId, seatId, auctionId: auction._id.toString() }, 'Seat auction opened');
    res.json({ success: true, auction });
});

export const cancelSeatAuction = asyncHandler(async (req, res) => {
    const { showId, auctionId } = req.params;

    const show = await loadShowForAdmin(showId, req.adminContext);
    const auction = await SeatAuction.findOneAndUpdate(
        { _id: auctionId, show: show._id, status: 'active' },
        { $set: { status: 'cancelled' } },
        { new: true }
    );
    if (!auction) {
        throw new AppError('Active auction not found', 404, 'AUCTION_NOT_FOUND');
    }

    await releaseSeatsAndNotifyWaitlist(show._id, [auction.seatId]);
    if (show.auctionSeat === auction.seatId) {
        show.auctionSeat = null;
        await show.save();
    }

    await recordAudit({
        req, action: 'update', entityType: 'SeatAuction', entityId: auction._id,
        diff: { before: { status: 'active' }, after: { status: 'cancelled' } },
    });

    req.log.info({ showId, auctionId }, 'Seat auction cancelled, seat released to normal sale');
    res.json({ success: true, message: 'Auction cancelled, seat released to normal sale' });
});

export const getSeatAuction = asyncHandler(async (req, res) => {
    const { showId } = req.params;

    const auction = await SeatAuction.findOne({ show: showId, status: 'active' });
    if (!auction) {
        return res.json({ success: true, auction: null });
    }

    const highestBid = auction.bids.reduce((max, bid) => Math.max(max, bid.amount), 0);
    res.json({
        success: true,
        auction: {
            _id: auction._id,
            seatId: auction.seatId,
            closesAt: auction.closesAt,
            highestBid: highestBid || null,
            bidCount: auction.bids.length,
        },
    });
});

export const placeBid = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { auctionId } = req.params;
    const { amount } = req.body;

    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
        throw new AppError('amount must be a positive number', 400, 'INVALID_INPUT');
    }

    const auction = await SeatAuction.findById(auctionId);
    if (!auction || auction.status !== 'active') {
        throw new AppError('Auction not found or no longer active', 404, 'AUCTION_NOT_FOUND');
    }
    if (auction.closesAt.getTime() <= Date.now()) {
        throw new AppError('This auction is closing, no more bids are accepted', 409, 'AUCTION_CLOSED');
    }

    const highestBid = auction.bids.reduce((max, bid) => Math.max(max, bid.amount), 0);
    if (amount <= highestBid) {
        throw new AppError(`Bid must exceed the current highest bid of ${highestBid}`, 409, 'BID_TOO_LOW');
    }

    const updated = await SeatAuction.findOneAndUpdate(
        { _id: auctionId, status: 'active', bids: { $not: { $elemMatch: { amount: { $gte: amount } } } } },
        { $push: { bids: { userId, amount, at: new Date() } } },
        { new: true }
    );
    if (!updated) {
        throw new AppError('Someone just placed a higher bid, please try again', 409, 'BID_TOO_LOW');
    }

    const newHighest = updated.bids.reduce((max, bid) => Math.max(max, bid.amount), 0);
    req.log.info({ auctionId, userId, amount }, 'Bid placed on seat auction');
    res.json({ success: true, highestBid: newHighest });
});
