import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';
import { createTestTheater, createTestScreen, createTestMovie, createTestShow } from './helpers/factories.js';

let CaptionSubmission, Booking, submitCaption, submitCaptionTrack, getCaptionCues, voteCaption, listCaptionsForMovie;

beforeAll(async () => {
    await startTestDb();
    ({ default: CaptionSubmission } = await import('../models/CaptionSubmission.js'));
    ({ default: Booking } = await import('../models/Booking.js'));
    await import('../models/User.js'); // registers the User model for .populate('contributorId')
    ({ submitCaption, submitCaptionTrack, getCaptionCues, voteCaption, listCaptionsForMovie } =
        await import('../controllers/captionController.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
});

const req = (overrides) => createMockReq({ userId: 'user-a', ...overrides });

const setupWatchedMovie = async ({ userId = 'user-a' } = {}) => {
    const theater = await createTestTheater();
    const screen = await createTestScreen(theater._id);
    const movie = await createTestMovie();
    const show = await createTestShow(movie._id, screen._id, {
        showDateTime: new Date(Date.now() - 24 * 60 * 60 * 1000), // past show
    });
    await Booking.create({
        user: userId, show: show._id.toString(), amount: 200, bookedSeats: ['A1'],
        isPaid: true, status: 'confirmed',
    });
    return { theater, screen, movie, show };
};

describe('submitCaption', () => {
    it('succeeds for a user with a paid booking on a past show', async () => {
        const { movie } = await setupWatchedMovie();

        const result = await invokeController(submitCaption, req({
            body: { movieId: movie._id, language: 'Spanish', fileUrl: 'https://example.com/captions.srt' },
        }));

        expect(result.statusCode).toBe(200);
        expect(result.body.submission.language).toBe('Spanish');
        expect(result.body.submission.contributorId).toBe('user-a');
    });

    it('rejects a user with no booking', async () => {
        const movie = await createTestMovie();

        const result = await invokeController(submitCaption, req({
            body: { movieId: movie._id, language: 'Spanish', fileUrl: 'https://example.com/captions.srt' },
        }));

        expect(result.statusCode).toBe(403);
        expect(result.body.code).toBe('NOT_ELIGIBLE_TO_SUBMIT');
    });

    it('rejects a malformed fileUrl', async () => {
        const { movie } = await setupWatchedMovie();

        const result = await invokeController(submitCaption, req({
            body: { movieId: movie._id, language: 'Spanish', fileUrl: 'not-a-url' },
        }));

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('INVALID_INPUT');
    });

    it('rejects a duplicate movie+language+contributor submission', async () => {
        const { movie } = await setupWatchedMovie();
        await CaptionSubmission.create({
            movieId: movie._id, language: 'Spanish', contributorId: 'user-a', fileUrl: 'https://example.com/a.srt',
        });

        const result = await invokeController(submitCaption, req({
            body: { movieId: movie._id, language: 'Spanish', fileUrl: 'https://example.com/b.srt' },
        }));

        expect(result.statusCode).toBe(409);
        expect(result.body.code).toBe('DUPLICATE_SUBMISSION');
    });
});

describe('caption track upload and playback', () => {
    const srt = '1\n00:00:01,000 --> 00:00:02,500\nHello cinema';

    it('accepts a verified viewer upload and returns timed cues without exposing file content', async () => {
        const { movie } = await setupWatchedMovie();
        const result = await invokeController(submitCaptionTrack, req({
            query: { movieId: movie._id.toString(), language: 'Spanish', format: 'srt' },
            body: srt,
        }));

        expect(result.statusCode).toBe(200);
        expect(result.body.submission.captionFormat).toBe('srt');
        expect(result.body.submission.captionContent).toBeUndefined();

        const cueResult = await invokeController(getCaptionCues, createMockReq({
            params: { submissionId: result.body.submission._id.toString() },
        }));
        expect(cueResult.statusCode, JSON.stringify(cueResult.body)).toBe(200);
        expect(cueResult.body.cues).toEqual([{ startTime: 1, endTime: 2.5, text: 'Hello cinema' }]);
    });

    it('does not serve a track that is not the language community default', async () => {
        const { movie } = await setupWatchedMovie({ userId: 'user-b' });
        const older = await CaptionSubmission.create({
            movieId: movie._id,
            language: 'Spanish',
            contributorId: 'user-b',
            captionContent: srt,
            captionFormat: 'srt',
        });
        const newer = await CaptionSubmission.create({
            movieId: movie._id,
            language: 'Spanish',
            contributorId: 'user-c',
            captionContent: srt,
            captionFormat: 'srt',
            votes: [{ userId: 'user-d', choice: 'up' }],
        });

        const olderResult = await invokeController(getCaptionCues, createMockReq({
            params: { submissionId: older._id.toString() },
        }));
        const newerResult = await invokeController(getCaptionCues, createMockReq({
            params: { submissionId: newer._id.toString() },
        }));

        expect(olderResult.statusCode).toBe(404);
        expect(olderResult.body.code).toBe('CAPTION_TRACK_NOT_FOUND');
        expect(newerResult.statusCode, JSON.stringify(newerResult.body)).toBe(200);
    });

    it('returns not found for malformed submission IDs', async () => {
        const result = await invokeController(getCaptionCues, createMockReq({
            params: { submissionId: 'not-an-object-id' },
        }));
        expect(result.statusCode).toBe(404);
        expect(result.body.code).toBe('SUBMISSION_NOT_FOUND');
    });
});

describe('voteCaption', () => {
    it('rejects a non-verified-viewer', async () => {
        const { movie } = await setupWatchedMovie({ userId: 'user-b' });
        const submission = await CaptionSubmission.create({
            movieId: movie._id, language: 'Spanish', contributorId: 'user-b', fileUrl: 'https://example.com/a.srt',
        });

        const result = await invokeController(voteCaption, req({
            params: { submissionId: submission._id.toString() }, body: { choice: 'up' },
        }));

        expect(result.statusCode).toBe(403);
        expect(result.body.code).toBe('NOT_ELIGIBLE_TO_VOTE');
    });

    it('rejects self-voting', async () => {
        const { movie } = await setupWatchedMovie();
        const submission = await CaptionSubmission.create({
            movieId: movie._id, language: 'Spanish', contributorId: 'user-a', fileUrl: 'https://example.com/a.srt',
        });

        const result = await invokeController(voteCaption, req({
            params: { submissionId: submission._id.toString() }, body: { choice: 'up' },
        }));

        expect(result.statusCode).toBe(403);
        expect(result.body.code).toBe('SELF_VOTE_FORBIDDEN');
    });

    it('is idempotent per user — revoting changes the vote instead of adding a second one', async () => {
        const { movie } = await setupWatchedMovie({ userId: 'user-b' });
        // user-a is a separate verified viewer who votes (not the contributor)
        const theater2 = await createTestTheater({ name: 'Other', slug: 'other', contactEmail: 'other@example.com' });
        const screen2 = await createTestScreen(theater2._id);
        const show2 = await createTestShow(movie._id, screen2._id, { showDateTime: new Date(Date.now() - 24 * 60 * 60 * 1000) });
        await Booking.create({ user: 'user-a', show: show2._id.toString(), amount: 200, bookedSeats: ['A1'], isPaid: true, status: 'confirmed' });

        const submission = await CaptionSubmission.create({
            movieId: movie._id, language: 'Spanish', contributorId: 'user-b', fileUrl: 'https://example.com/a.srt',
        });

        await invokeController(voteCaption, req({
            params: { submissionId: submission._id.toString() }, body: { choice: 'up' },
        }));
        const result = await invokeController(voteCaption, req({
            params: { submissionId: submission._id.toString() }, body: { choice: 'down' },
        }));

        expect(result.statusCode).toBe(200);
        expect(result.body.submission.votes).toHaveLength(1);
        expect(result.body.submission.votes[0].choice).toBe('down');
    });

    it('rejects an invalid choice', async () => {
        const { movie } = await setupWatchedMovie({ userId: 'user-b' });
        const submission = await CaptionSubmission.create({
            movieId: movie._id, language: 'Spanish', contributorId: 'user-b', fileUrl: 'https://example.com/a.srt',
        });

        const result = await invokeController(voteCaption, req({
            params: { submissionId: submission._id.toString() }, body: { choice: 'sideways' },
        }));

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('INVALID_CHOICE');
    });
});

describe('listCaptionsForMovie', () => {
    it('returns an empty list for a movie with no submissions, not an error', async () => {
        const movie = await createTestMovie();

        const result = await invokeController(listCaptionsForMovie, createMockReq({ params: { movieId: movie._id } }));

        expect(result.statusCode).toBe(200);
        expect(result.body.languages).toEqual([]);
    });

    it('marks the highest-scored submission per language as isCommunityDefault', async () => {
        const movie = await createTestMovie();
        const winner = await CaptionSubmission.create({
            movieId: movie._id, language: 'Spanish', contributorId: 'user-a', fileUrl: 'https://example.com/a.srt',
            votes: [{ userId: 'user-b', choice: 'up' }, { userId: 'user-c', choice: 'up' }],
        });
        const loser = await CaptionSubmission.create({
            movieId: movie._id, language: 'Spanish', contributorId: 'user-b', fileUrl: 'https://example.com/b.srt',
            votes: [{ userId: 'user-c', choice: 'up' }],
        });

        const result = await invokeController(listCaptionsForMovie, createMockReq({ params: { movieId: movie._id } }));

        const spanish = result.body.languages.find(l => l.language === 'Spanish');
        const winnerEntry = spanish.submissions.find(s => s._id.toString() === winner._id.toString());
        const loserEntry = spanish.submissions.find(s => s._id.toString() === loser._id.toString());
        expect(winnerEntry.isCommunityDefault).toBe(true);
        expect(loserEntry.isCommunityDefault).toBe(false);
    });

    it('breaks ties in score by earliest createdAt', async () => {
        const movie = await createTestMovie();
        const earlier = await CaptionSubmission.create({
            movieId: movie._id, language: 'French', contributorId: 'user-a', fileUrl: 'https://example.com/a.srt',
        });
        await new Promise(resolve => setTimeout(resolve, 5));
        const later = await CaptionSubmission.create({
            movieId: movie._id, language: 'French', contributorId: 'user-b', fileUrl: 'https://example.com/b.srt',
        });

        const result = await invokeController(listCaptionsForMovie, createMockReq({ params: { movieId: movie._id } }));

        const french = result.body.languages.find(l => l.language === 'French');
        const earlierEntry = french.submissions.find(s => s._id.toString() === earlier._id.toString());
        const laterEntry = french.submissions.find(s => s._id.toString() === later._id.toString());
        expect(earlierEntry.isCommunityDefault).toBe(true);
        expect(laterEntry.isCommunityDefault).toBe(false);
    });
});
