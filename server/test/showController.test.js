import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';
import { createTestTheater, createTestScreen, createTestMovie } from './helpers/factories.js';

vi.mock('../inngest/index.js', () => ({
    inngest: { send: vi.fn().mockResolvedValue(undefined) },
}));

let Show, SingAlongVote, addShow;

beforeAll(async () => {
    await startTestDb();
    ({ default: Show } = await import('../models/Show.js'));
    ({ default: SingAlongVote } = await import('../models/SingAlongVote.js'));
    ({ addShow } = await import('../controllers/showController.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
});

const addShowReq = ({ userId, adminContext, body }) =>
    createMockReq({ userId, adminContext, body });

describe('addShow — theater scoping', () => {
    it('rejects a theaterAdmin adding a show to a screen at a different theater', async () => {
        const theaterA = await createTestTheater();
        const theaterB = await createTestTheater({ name: 'INOX', slug: 'inox-mumbai', city: 'Mumbai', contactEmail: 'inox@example.com' });
        const screenB = await createTestScreen(theaterB._id);
        const movie = await createTestMovie();

        const req = addShowReq({
            userId: 'theater-admin-1',
            adminContext: { role: 'theaterAdmin', theaterId: theaterA._id.toString() },
            body: {
                movieId: movie._id,
                screenId: screenB._id.toString(),
                showsInput: [{ date: '2026-08-01', time: ['14:00'] }],
                showPrice: 250,
            },
        });

        const result = await invokeController(addShow, req);

        expect(result.statusCode).toBe(403);
        expect(result.body.code).toBe('NOT_AUTHORIZED');
    });

    it('allows a theaterAdmin to add a show to their own theater\'s screen', async () => {
        const theaterA = await createTestTheater();
        const screenA = await createTestScreen(theaterA._id);
        const movie = await createTestMovie();

        const req = addShowReq({
            userId: 'theater-admin-1',
            adminContext: { role: 'theaterAdmin', theaterId: theaterA._id.toString() },
            body: {
                movieId: movie._id,
                screenId: screenA._id.toString(),
                showsInput: [{ date: '2026-08-01', time: ['14:00'] }],
                showPrice: 250,
            },
        });

        const result = await invokeController(addShow, req);

        expect(result.statusCode).toBe(200);
    });

    it('allows a superAdmin to add a show to any theater\'s screen', async () => {
        const theaterB = await createTestTheater({ name: 'INOX', slug: 'inox-mumbai', city: 'Mumbai', contactEmail: 'inox@example.com' });
        const screenB = await createTestScreen(theaterB._id);
        const movie = await createTestMovie();

        const req = addShowReq({
            userId: 'super-1',
            adminContext: { role: 'superAdmin', theaterId: null },
            body: {
                movieId: movie._id,
                screenId: screenB._id.toString(),
                showsInput: [{ date: '2026-08-01', time: ['14:00'] }],
                showPrice: 250,
            },
        });

        const result = await invokeController(addShow, req);

        expect(result.statusCode).toBe(200);
    });
});

describe('addShow — staged ticket releases', () => {
    it('stores an incremental 100% schedule on each created show', async () => {
        const theater = await createTestTheater();
        const screen = await createTestScreen(theater._id);
        const movie = await createTestMovie();
        const releaseSchedule = [
            { percentage: 30, releasesAt: '2026-08-01T00:00:00.000Z' },
            { percentage: 70, releasesAt: '2026-08-01T04:00:00.000Z' },
        ];

        const result = await invokeController(addShow, addShowReq({
            userId: 'theater-admin-1',
            adminContext: { role: 'theaterAdmin', theaterId: theater._id.toString() },
            body: {
                movieId: movie._id,
                screenId: screen._id.toString(),
                showsInput: [{ date: '2026-08-01', time: ['14:00'] }],
                showPrice: 250,
                releaseSchedule,
            },
        }));

        expect(result.statusCode).toBe(200);
        const createdShow = await Show.findOne({ movie: movie._id });
        expect(createdShow.releaseSchedule.map(wave => wave.percentage)).toEqual([30, 70]);
    });

    describe('addShow — approved sing-along vote', () => {
        it('creates a labeled show from the approved theater and title, then marks the vote scheduled', async () => {
            const theater = await createTestTheater();
            const screen = await createTestScreen(theater._id);
            const movie = await createTestMovie('sing-along-movie', { genres: [{ name: 'Music' }] });
            const otherMovie = await createTestMovie('other-sing-along-movie', { genres: [{ name: 'Musical' }] });
            const vote = await SingAlongVote.create({
                theaterId: theater._id,
                candidateMovieIds: [movie._id, otherMovie._id],
                status: 'approved',
                winningMovieId: movie._id,
                selectedMovieId: movie._id,
            });

            const result = await invokeController(addShow, addShowReq({
                userId: 'theater-admin-1',
                adminContext: { role: 'theaterAdmin', theaterId: theater._id.toString() },
                body: {
                    movieId: movie._id,
                    screenId: screen._id.toString(),
                    showsInput: [{ date: '2026-08-01', time: ['14:00'] }],
                    showPrice: 250,
                    isSingAlong: true,
                    singAlongVoteId: vote._id.toString(),
                },
            }));

            expect(result.statusCode).toBe(200);
            const createdShow = await Show.findOne({ movie: movie._id });
            expect(createdShow.isSingAlong).toBe(true);
            expect(createdShow.singAlongVoteId.toString()).toBe(vote._id.toString());
            expect((await SingAlongVote.findById(vote._id)).status).toBe('scheduled');
        });

        it('does not allow a show to use an unresolved or mismatched vote', async () => {
            const theater = await createTestTheater();
            const screen = await createTestScreen(theater._id);
            const movie = await createTestMovie('sing-along-movie', { genres: [{ name: 'Music' }] });
            const otherMovie = await createTestMovie('other-sing-along-movie', { genres: [{ name: 'Musical' }] });
            const vote = await SingAlongVote.create({
                theaterId: theater._id,
                candidateMovieIds: [movie._id, otherMovie._id],
                status: 'open',
            });

            const result = await invokeController(addShow, addShowReq({
                userId: 'theater-admin-1',
                adminContext: { role: 'theaterAdmin', theaterId: theater._id.toString() },
                body: {
                    movieId: movie._id,
                    screenId: screen._id.toString(),
                    showsInput: [{ date: '2026-08-01', time: ['14:00'] }],
                    showPrice: 250,
                    isSingAlong: true,
                    singAlongVoteId: vote._id.toString(),
                },
            }));

            expect(result.statusCode).toBe(409);
            expect(result.body.code).toBe('SING_ALONG_NOT_APPROVED');
        });
    });

    it('rejects schedules that do not total 100%', async () => {
        const theater = await createTestTheater();
        const screen = await createTestScreen(theater._id);
        const movie = await createTestMovie();

        const result = await invokeController(addShow, addShowReq({
            userId: 'theater-admin-1',
            adminContext: { role: 'theaterAdmin', theaterId: theater._id.toString() },
            body: {
                movieId: movie._id,
                screenId: screen._id.toString(),
                showsInput: [{ date: '2026-08-01', time: ['14:00'] }],
                showPrice: 250,
                releaseSchedule: [
                    { percentage: 30, releasesAt: '2026-08-01T00:00:00.000Z' },
                    { percentage: 60, releasesAt: '2026-08-01T04:00:00.000Z' },
                ],
            },
        }));

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('INVALID_RELEASE_SCHEDULE');
    });

    it('rejects release waves scheduled at or after showtime', async () => {
        const theater = await createTestTheater();
        const screen = await createTestScreen(theater._id);
        const movie = await createTestMovie();

        const result = await invokeController(addShow, addShowReq({
            userId: 'theater-admin-1',
            adminContext: { role: 'theaterAdmin', theaterId: theater._id.toString() },
            body: {
                movieId: movie._id,
                screenId: screen._id.toString(),
                showsInput: [{ date: '2026-08-01', time: ['14:00'] }],
                showPrice: 250,
                releaseSchedule: [
                    { percentage: 30, releasesAt: '2026-08-01T00:00:00.000Z' },
                    { percentage: 70, releasesAt: '2026-08-01T09:00:00.000Z' },
                ],
            },
        }));

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('INVALID_RELEASE_SCHEDULE');
    });
});
