import Booking from '../models/Booking.js';
import Show from '../models/Show.js';
import Review from '../models/Review.js';
import asyncHandler from '../utils/asyncHandler.js';
import AppError from '../utils/AppError.js';
import { isMysteryRevealed } from '../utils/mysteryMovie.js';
import {
    deleteVoiceNote,
    getVoiceAudioFormat,
    moderateReviewText,
    transcribeVoiceNote,
    uploadVoiceNote,
} from '../utils/voiceReviewServices.js';

const MAX_VOICE_NOTE_BYTES = 8 * 1024 * 1024;
const approvedReviewFilter = {
    $or: [{ moderationStatus: { $exists: false } }, { moderationStatus: 'approved' }],
};

export const userHasWatchedMovie = async (userId, movieId) => {
    const shows = await Show.find(
        { movie: movieId, showDateTime: { $lt: new Date() } },
        { isMysteryMovie: 1, mysteryRevealAt: 1 }
    );
    const revealedShowIds = shows
        .filter(show => isMysteryRevealed(show, { isPaid: true }))
        .map(show => show._id.toString());
    if (revealedShowIds.length === 0) return false;

    const booking = await Booking.findOne({
        user: userId,
        isPaid: true,
        show: { $in: revealedShowIds },
    });

    return Boolean(booking);
};

export const upsertReview = asyncHandler(async (req, res) => {
    const userId = req.auth().userId;
    const { movieId, rating, text, spoiler } = req.body;

    if (!movieId || typeof movieId !== 'string') {
        throw new AppError('movieId is required', 400, 'INVALID_INPUT');
    }
    const parsedRating = Number(rating);
    if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
        throw new AppError('rating must be an integer between 1 and 5', 400, 'INVALID_INPUT');
    }

    const eligible = await userHasWatchedMovie(userId, movieId);
    if (!eligible) {
        throw new AppError(
            'You can only review movies you have a completed, paid booking for.',
            403,
            'NOT_ELIGIBLE_TO_REVIEW'
        );
    }

    const reviewText = typeof text === 'string' ? text.trim() : '';
    let moderationStatus = 'approved';
    let moderationReason = null;
    if (reviewText) {
        try {
            if (await moderateReviewText(reviewText)) {
                moderationStatus = 'pending';
                moderationReason = 'content_flagged';
            }
        } catch (error) {
            moderationStatus = 'pending';
            moderationReason = 'moderation_unavailable';
            req.log.warn({ err: error, movieId, userId }, 'Review queued because moderation was unavailable');
        }
    }

    const previousReview = await Review.findOne({ user: userId, movie: movieId }).select('+audioPublicId');
    const review = await Review.findOneAndUpdate(
        { user: userId, movie: movieId },
        {
            $set: {
                rating: parsedRating,
                text: reviewText,
                spoiler: Boolean(spoiler),
                transcriptStatus: 'none',
                moderationStatus,
                moderationReason,
            },
            $unset: { audioUrl: 1, audioPublicId: 1 },
        },
        { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
    );

    if (previousReview?.audioPublicId) {
        try {
            await deleteVoiceNote(previousReview.audioPublicId);
        } catch (error) {
            req.log.error({ err: error, audioPublicId: previousReview.audioPublicId }, 'Failed to remove replaced voice review');
        }
    }

    res.json({ success: true, review, pendingModeration: moderationStatus === 'pending' });
});

export const submitVoiceReview = asyncHandler(async (req, res) => {
    const userId = req.auth().userId;
    const movieId = req.headers['x-movie-id'];
    const rating = Number(req.headers['x-rating']);
    const spoiler = req.headers['x-spoiler'] === 'true';
    const mimeType = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
    const audio = req.body;

    if (typeof movieId !== 'string' || !movieId.trim()) {
        throw new AppError('movieId is required', 400, 'INVALID_INPUT');
    }
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        throw new AppError('rating must be an integer between 1 and 5', 400, 'INVALID_INPUT');
    }
    if (!getVoiceAudioFormat(mimeType)) {
        throw new AppError('Use a supported audio format (WebM, MP4, MP3, or WAV)', 400, 'INVALID_AUDIO_FORMAT');
    }
    if (!Buffer.isBuffer(audio) || audio.length === 0 || audio.length > MAX_VOICE_NOTE_BYTES) {
        throw new AppError('Voice notes must be non-empty and no larger than 8 MB', 400, 'INVALID_AUDIO_SIZE');
    }

    const eligible = await userHasWatchedMovie(userId, movieId);
    if (!eligible) {
        throw new AppError(
            'You can only review movies you have a completed, paid booking for.',
            403,
            'NOT_ELIGIBLE_TO_REVIEW'
        );
    }

    const previousReview = await Review.findOne({ user: userId, movie: movieId }).select('+audioPublicId');
    const { audioUrl, audioPublicId } = await uploadVoiceNote(audio, mimeType);
    let reviewText = '';
    let transcriptStatus = 'unavailable';
    let moderationStatus = 'pending';
    let moderationReason = 'transcription_unavailable';

    try {
        reviewText = await transcribeVoiceNote(audio, mimeType);
        transcriptStatus = 'available';
        try {
            moderationStatus = await moderateReviewText(reviewText) ? 'pending' : 'approved';
            moderationReason = moderationStatus === 'pending' ? 'content_flagged' : null;
        } catch (error) {
            moderationReason = 'moderation_unavailable';
            req.log.warn({ err: error, movieId, userId }, 'Voice review queued because moderation was unavailable');
        }
    } catch (error) {
        req.log.warn({ err: error, movieId, userId }, 'Voice review queued because transcription was unavailable');
    }

    let review;
    try {
        review = await Review.findOneAndUpdate(
            { user: userId, movie: movieId },
            {
                $set: {
                    rating,
                    text: reviewText,
                    spoiler,
                    audioUrl,
                    audioPublicId,
                    transcriptStatus,
                    moderationStatus,
                    moderationReason,
                },
            },
            { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
        );
    } catch (error) {
        try {
            await deleteVoiceNote(audioPublicId);
        } catch (cleanupError) {
            req.log.error({ err: cleanupError, audioPublicId }, 'Failed to clean up an unlinked voice review');
        }
        throw error;
    }

    if (previousReview?.audioPublicId && previousReview.audioPublicId !== audioPublicId) {
        try {
            await deleteVoiceNote(previousReview.audioPublicId);
        } catch (error) {
            req.log.error({ err: error, audioPublicId: previousReview.audioPublicId }, 'Failed to remove replaced voice review');
        }
    }

    req.log.info({ movieId, userId, moderationStatus, transcriptStatus }, 'Voice review submitted');
    res.json({ success: true, review, pendingModeration: moderationStatus === 'pending' });
});

export const getMovieReviews = asyncHandler(async (req, res) => {
    const { movieId } = req.params;

    const [reviews, [stats]] = await Promise.all([
        Review.find({ movie: movieId, ...approvedReviewFilter })
            .select('-audioPublicId -moderationReason')
            .populate('user', 'name image')
            .sort({ updatedAt: -1 }),
        Review.aggregate([
            { $match: { movie: movieId, ...approvedReviewFilter } },
            { $group: { _id: null, averageRating: { $avg: '$rating' }, reviewCount: { $sum: 1 } } },
        ]),
    ]);

    res.json({
        success: true,
        reviews,
        averageRating: stats?.averageRating ?? null,
        reviewCount: stats?.reviewCount ?? 0,
    });
});

export const getMyReviewForMovie = asyncHandler(async (req, res) => {
    const userId = req.auth().userId;
    const { movieId } = req.params;

    const review = await Review.findOne({ user: userId, movie: movieId });
    res.json({ success: true, review });
});

export const getPendingReviewModeration = asyncHandler(async (_req, res) => {
    const reviews = await Review.find({ moderationStatus: 'pending' })
        .populate('user', 'name')
        .populate('movie', 'title')
        .sort({ updatedAt: 1 });

    res.json({ success: true, reviews });
});

export const resolveReviewModeration = asyncHandler(async (req, res) => {
    const { reviewId } = req.params;
    const { action } = req.body;
    if (!['approve', 'reject'].includes(action)) {
        throw new AppError('action must be "approve" or "reject"', 400, 'INVALID_INPUT');
    }

    const moderationStatus = action === 'approve' ? 'approved' : 'rejected';
    const pendingReview = await Review.findOne({ _id: reviewId, moderationStatus: 'pending' })
        .select('+audioPublicId');
    if (!pendingReview) {
        throw new AppError('Pending review not found', 404, 'REVIEW_NOT_FOUND');
    }

    const update = { $set: { moderationStatus, moderationReason: null } };
    if (action === 'reject' && pendingReview.audioPublicId) {
        update.$set.audioUrl = null;
        update.$unset = { audioPublicId: 1 };
    }
    const review = await Review.findOneAndUpdate(
        { _id: reviewId, moderationStatus: 'pending' },
        update,
        { new: true, runValidators: true }
    );
    if (!review) {
        throw new AppError('Pending review not found', 404, 'REVIEW_NOT_FOUND');
    }

    if (action === 'reject' && pendingReview.audioPublicId) {
        try {
            await deleteVoiceNote(pendingReview.audioPublicId);
        } catch (error) {
            req.log.error({ err: error, audioPublicId: pendingReview.audioPublicId }, 'Failed to remove rejected voice review');
        }
    }

    req.log.info({ reviewId, action, adminId: req.auth().userId }, 'Review moderation resolved');
    res.json({ success: true, review });
});

export const getMovieWatchedStatus = asyncHandler(async (req, res) => {
    const userId = req.auth().userId;
    const { movieId } = req.params;

    const watched = await userHasWatchedMovie(userId, movieId);
    res.json({ success: true, watched });
});
