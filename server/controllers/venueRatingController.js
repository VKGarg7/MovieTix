import mongoose from 'mongoose';
import Booking from '../models/Booking.js';
import Screen from '../models/Screen.js';
import VenueRating from '../models/VenueRating.js';
import asyncHandler from '../utils/asyncHandler.js';
import AppError from '../utils/AppError.js';

const DIMENSION_KEYS = ['sound', 'seatComfort', 'cleanliness', 'temperature'];
const MIN_RATINGS_FOR_SCORE = 5;
const MIN_RATINGS_PER_WEEK_FOR_TREND = 3;
const DECLINE_THRESHOLD = 0.5;

const validateDimensions = (dimensions) => {
    if (!dimensions || typeof dimensions !== 'object' || Array.isArray(dimensions)) return false;
    return Object.keys(dimensions).every(key => DIMENSION_KEYS.includes(key))
        && DIMENSION_KEYS.every(key => Number.isInteger(dimensions[key]) && dimensions[key] >= 1 && dimensions[key] <= 5);
};

export const submitVenueRating = asyncHandler(async (req, res) => {
    const userId = req.auth().userId;
    const { bookingId, dimensions } = req.body;

    if (!mongoose.Types.ObjectId.isValid(bookingId)) {
        throw new AppError('A valid bookingId is required', 400, 'INVALID_INPUT');
    }
    if (!validateDimensions(dimensions)) {
        throw new AppError('Each venue rating must be an integer between 1 and 5', 400, 'INVALID_INPUT');
    }

    const booking = await Booking.findOne({
        _id: bookingId,
        user: userId,
        isPaid: true,
        status: { $nin: ['cancelled', 'pending-cancellation'] },
    }).populate({
        path: 'show',
        select: 'showDateTime isCancelled screen',
        populate: { path: 'screen', select: 'theater' },
    });

    if (!booking || !booking.show || booking.show.isCancelled || booking.show.showDateTime > new Date()) {
        throw new AppError('Venue ratings are available after a completed, paid booking', 403, 'NOT_ELIGIBLE_TO_RATE_VENUE');
    }
    if (!booking.show.screen?.theater) {
        throw new AppError('The booking is not associated with a theater screen', 400, 'VENUE_NOT_FOUND');
    }

    const rating = await VenueRating.findOneAndUpdate(
        { bookingId: booking._id },
        {
            $set: {
                userId,
                theaterId: booking.show.screen.theater,
                screenId: booking.show.screen._id,
                dimensions,
            },
        },
        { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );

    res.json({ success: true, rating });
});

const roundScore = (value) => value == null ? null : Math.round(value * 10) / 10;

export const getAdminVenueQuality = asyncHandler(async (req, res) => {
    const { role, theaterId: adminTheaterId } = req.adminContext;
    let scopedTheaterId = role === 'theaterAdmin' ? adminTheaterId : null;

    if (role === 'superAdmin' && req.query.theaterId) {
        if (!mongoose.Types.ObjectId.isValid(req.query.theaterId)) {
            throw new AppError('theaterId must be a valid ID', 400, 'INVALID_INPUT');
        }
        scopedTheaterId = req.query.theaterId;
    }

    const theaterObjectId = scopedTheaterId ? new mongoose.Types.ObjectId(scopedTheaterId) : null;
    const screenFilter = theaterObjectId ? { theater: theaterObjectId } : {};
    const ratingFilter = theaterObjectId ? { theaterId: theaterObjectId } : {};
    const now = new Date();
    const recentStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const previousStart = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

    const [screens, overallRows, trendRows] = await Promise.all([
        Screen.find(screenFilter)
            .select('name theater')
            .populate({ path: 'theater', select: 'name city' })
            .sort({ theater: 1, name: 1 }),
        VenueRating.aggregate([
            { $match: ratingFilter },
            {
                $group: {
                    _id: '$screenId',
                    ratingCount: { $sum: 1 },
                    sound: { $avg: '$dimensions.sound' },
                    seatComfort: { $avg: '$dimensions.seatComfort' },
                    cleanliness: { $avg: '$dimensions.cleanliness' },
                    temperature: { $avg: '$dimensions.temperature' },
                },
            },
        ]),
        VenueRating.aggregate([
            { $match: { ...ratingFilter, createdAt: { $gte: previousStart, $lte: now } } },
            {
                $group: {
                    _id: {
                        screenId: '$screenId',
                        period: { $cond: [{ $gte: ['$createdAt', recentStart] }, 'recent', 'previous'] },
                    },
                    ratingCount: { $sum: 1 },
                    sound: { $avg: '$dimensions.sound' },
                    seatComfort: { $avg: '$dimensions.seatComfort' },
                    cleanliness: { $avg: '$dimensions.cleanliness' },
                    temperature: { $avg: '$dimensions.temperature' },
                },
            },
        ]),
    ]);

    const overallByScreen = new Map(overallRows.map(row => [row._id.toString(), row]));
    const trendsByScreen = new Map();
    for (const row of trendRows) {
        const screenId = row._id.screenId.toString();
        const trend = trendsByScreen.get(screenId) || {};
        trend[row._id.period] = row;
        trendsByScreen.set(screenId, trend);
    }

    const venueQuality = screens.map(screen => {
        const screenId = screen._id.toString();
        const overall = overallByScreen.get(screenId);
        const weekly = trendsByScreen.get(screenId) || {};
        const enoughData = (overall?.ratingCount || 0) >= MIN_RATINGS_FOR_SCORE;
        const dimensions = Object.fromEntries(DIMENSION_KEYS.map(key => {
            const recent = weekly.recent;
            const previous = weekly.previous;
            const hasTrendData = (recent?.ratingCount || 0) >= MIN_RATINGS_PER_WEEK_FOR_TREND
                && (previous?.ratingCount || 0) >= MIN_RATINGS_PER_WEEK_FOR_TREND;
            const recentAverage = hasTrendData ? roundScore(recent[key]) : null;
            const previousAverage = hasTrendData ? roundScore(previous[key]) : null;
            const change = hasTrendData ? roundScore(recent[key] - previous[key]) : null;

            return [key, {
                average: enoughData ? roundScore(overall?.[key]) : null,
                recentAverage,
                previousAverage,
                change,
                declining: hasTrendData && previous[key] - recent[key] >= DECLINE_THRESHOLD,
            }];
        }));

        return {
            screenId,
            screenName: screen.name,
            theaterId: screen.theater?._id || null,
            theaterName: screen.theater?.name || 'Unknown theater',
            city: screen.theater?.city || '',
            ratingCount: overall?.ratingCount || 0,
            enoughData,
            dimensions,
        };
    });

    res.json({ success: true, venueQuality });
});
