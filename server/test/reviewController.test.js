import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';
import { createTestMovie, createTestScreen, createTestShow, createTestTheater } from './helpers/factories.js';

vi.mock('../utils/voiceReviewServices.js', () => ({
    deleteVoiceNote: vi.fn(),
    getVoiceAudioFormat: (contentType) => {
        const mimeType = contentType?.split(';')[0]?.trim().toLowerCase();
        return ['audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/m4a']
            .includes(mimeType) ? { mimeType, extension: 'webm' } : null;
    },
    moderateReviewText: vi.fn(),
    transcribeVoiceNote: vi.fn(),
    uploadVoiceNote: vi.fn(),
}));

let Booking;
let getMovieReviews, getPendingReviewModeration, resolveReviewModeration, submitVoiceReview, upsertReview;
let deleteVoiceNote, moderateReviewText, transcribeVoiceNote, uploadVoiceNote;

beforeAll(async () => {
    await startTestDb();
    ({ default: Booking } = await import('../models/Booking.js'));
    await import('../models/User.js');
    ({ getMovieReviews, getPendingReviewModeration, resolveReviewModeration, submitVoiceReview, upsertReview } =
        await import('../controllers/reviewController.js'));
    ({ deleteVoiceNote, moderateReviewText, transcribeVoiceNote, uploadVoiceNote } =
        await import('../utils/voiceReviewServices.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
    vi.clearAllMocks();
    uploadVoiceNote.mockResolvedValue({
        audioUrl: 'https://res.cloudinary.com/test/video/upload/voice-review.webm',
        audioPublicId: 'voice-review',
    });
    deleteVoiceNote.mockResolvedValue(undefined);
});

const createVoiceRequest = (overrides = {}) => createMockReq({
    userId: 'viewer-1',
    headers: {
        'x-movie-id': 'test-movie-1',
        'x-rating': '4',
        'x-spoiler': 'false',
        'content-type': 'audio/webm;codecs=opus',
    },
    body: Buffer.from('voice note'),
    ...overrides,
});

const createWatchedBooking = async (userId = 'viewer-1') => {
    const theater = await createTestTheater();
    const screen = await createTestScreen(theater._id);
    const movie = await createTestMovie();
    const show = await createTestShow(movie._id, screen._id, {
        showDateTime: new Date(Date.now() - 60_000),
    });
    await Booking.create({
        user: userId,
        show: show._id.toString(),
        amount: 200,
        bookedSeats: ['A1'],
        isPaid: true,
        status: 'confirmed',
    });
};

describe('voice-note reviews', () => {
    it('transcribes, moderates, and publishes a verified viewer voice review', async () => {
        await createWatchedBooking();
        transcribeVoiceNote.mockResolvedValue('A wonderful film.');
        moderateReviewText.mockResolvedValue(false);

        const result = await invokeController(submitVoiceReview, createVoiceRequest());

        expect(result.statusCode).toBe(200);
        expect(result.body.review.text).toBe('A wonderful film.');
        expect(result.body.review.transcriptStatus).toBe('available');
        expect(result.body.review.moderationStatus).toBe('approved');
        expect(result.body.review.audioUrl).toContain('cloudinary.com');
        expect(result.body.pendingModeration).toBe(false);
        expect(moderateReviewText).toHaveBeenCalledWith('A wonderful film.');

        const publicReviews = await invokeController(getMovieReviews, createMockReq({
            params: { movieId: 'test-movie-1' },
        }));
        expect(publicReviews.body.reviews).toHaveLength(1);
        expect(publicReviews.body.averageRating).toBe(4);
    });

    it('keeps an audio-only clip private until a super-admin reviews it when transcription fails', async () => {
        await createWatchedBooking();
        transcribeVoiceNote.mockRejectedValue(new Error('transcription service unavailable'));

        const submitted = await invokeController(submitVoiceReview, createVoiceRequest());
        expect(submitted.statusCode).toBe(200);
        expect(submitted.body.review.text).toBe('');
        expect(submitted.body.review.transcriptStatus).toBe('unavailable');
        expect(submitted.body.review.moderationStatus).toBe('pending');
        expect(submitted.body.pendingModeration).toBe(true);

        const publicReviews = await invokeController(getMovieReviews, createMockReq({
            params: { movieId: 'test-movie-1' },
        }));
        expect(publicReviews.body.reviews).toHaveLength(0);
        expect(publicReviews.body.averageRating).toBeNull();

        const pending = await invokeController(getPendingReviewModeration, createMockReq({
            adminContext: { role: 'superAdmin', theaterId: null },
        }));
        expect(pending.body.reviews).toHaveLength(1);
        expect(pending.body.reviews[0].audioUrl).toContain('cloudinary.com');
        expect(pending.body.reviews[0].moderationReason).toBe('transcription_unavailable');

        const resolved = await invokeController(resolveReviewModeration, createMockReq({
            params: { reviewId: submitted.body.review._id.toString() },
            body: { action: 'approve' },
            userId: 'admin-1',
        }));
        expect(resolved.statusCode).toBe(200);
        expect(resolved.body.review.moderationStatus).toBe('approved');
    });

    it('uses transcript moderation for typed reviews and hides flagged content', async () => {
        await createWatchedBooking();
        moderateReviewText.mockResolvedValue(true);

        const submitted = await invokeController(upsertReview, createMockReq({
            userId: 'viewer-1',
            body: { movieId: 'test-movie-1', rating: 3, text: 'Flagged text' },
        }));

        expect(submitted.statusCode).toBe(200);
        expect(submitted.body.pendingModeration).toBe(true);
        expect(submitted.body.review.moderationStatus).toBe('pending');
        const publicReviews = await invokeController(getMovieReviews, createMockReq({
            params: { movieId: 'test-movie-1' },
        }));
        expect(publicReviews.body.reviews).toHaveLength(0);
    });

    it('removes rejected voice audio from storage', async () => {
        await createWatchedBooking();
        transcribeVoiceNote.mockRejectedValue(new Error('transcription service unavailable'));
        const submitted = await invokeController(submitVoiceReview, createVoiceRequest());

        const rejected = await invokeController(resolveReviewModeration, createMockReq({
            params: { reviewId: submitted.body.review._id.toString() },
            body: { action: 'reject' },
            userId: 'admin-1',
        }));

        expect(rejected.statusCode).toBe(200);
        expect(rejected.body.review.moderationStatus).toBe('rejected');
        expect(rejected.body.review.audioUrl).toBeNull();
        expect(deleteVoiceNote).toHaveBeenCalledWith('voice-review');
    });

    it('rejects unsupported audio and viewers without an eligible booking', async () => {
        const unsupported = await invokeController(submitVoiceReview, createVoiceRequest({
            headers: { 'x-movie-id': 'test-movie-1', 'x-rating': '4', 'content-type': 'audio/ogg' },
        }));
        expect(unsupported.statusCode).toBe(400);
        expect(uploadVoiceNote).not.toHaveBeenCalled();

        await createWatchedBooking('another-viewer');
        const notEligible = await invokeController(submitVoiceReview, createVoiceRequest());
        expect(notEligible.statusCode).toBe(403);
        expect(uploadVoiceNote).not.toHaveBeenCalled();
    });
});
