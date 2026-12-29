import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';
import { createTestTheater, createTestScreen, createTestMovie } from './helpers/factories.js';

let SingAlongVote;
let createSingAlongVote, castSingAlongVote, getTheaterSingAlongVote, getEligibleSingAlongMusicals, resolveSingAlongVote;

beforeAll(async () => {
    await startTestDb();
    ({ default: SingAlongVote } = await import('../models/SingAlongVote.js'));
    ({
        createSingAlongVote,
        castSingAlongVote,
        getTheaterSingAlongVote,
        getEligibleSingAlongMusicals,
        resolveSingAlongVote,
    } = await import('../controllers/singAlongVoteController.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
});

const adminReq = ({ userId = 'admin-1', theaterId, body = {}, params = {}, query = {}, role = 'superAdmin' } = {}) =>
    createMockReq({
        userId,
        body,
        params,
        query,
        adminContext: { role, theaterId: role === 'theaterAdmin' ? theaterId : null },
    });

describe('sing-along vote lifecycle', () => {
    it('offers only catalog musicals and lets users change their vote before admin approval', async () => {
        const theater = await createTestTheater();
        await createTestScreen(theater._id);
        const musicalA = await createTestMovie('musical-a', { title: 'Musical A', genres: [{ id: 10402, name: 'Music' }] });
        const musicalB = await createTestMovie('musical-b', { title: 'Musical B', genres: [{ name: 'Musical' }] });
        await createTestMovie('not-musical', { title: 'Not a Musical' });

        const eligible = await invokeController(getEligibleSingAlongMusicals, adminReq({
            query: { theaterId: theater._id.toString() },
        }));
        expect(eligible.statusCode).toBe(200);
        expect(eligible.body.movies.map(movie => movie._id).sort()).toEqual([musicalA._id, musicalB._id].sort());

        const created = await invokeController(createSingAlongVote, adminReq({
            body: { theaterId: theater._id.toString(), candidateMovieIds: [musicalA._id, musicalB._id] },
        }));
        expect(created.statusCode).toBe(201);
        const voteId = created.body.vote.voteId.toString();

        const cast = (userId, movieId) => invokeController(castSingAlongVote, createMockReq({
            userId,
            params: { theaterId: theater._id.toString() },
            body: { movieId },
        }));
        await cast('voter-1', musicalA._id);
        await cast('voter-1', musicalB._id);
        await cast('voter-2', musicalA._id);
        await cast('voter-3', musicalA._id);

        const publicState = await invokeController(getTheaterSingAlongVote, createMockReq({
            userId: 'voter-1',
            params: { theaterId: theater._id.toString() },
        }));
        expect(publicState.body.vote.totalVotes).toBe(3);
        expect(publicState.body.vote.myVote).toBe(musicalB._id);
        expect(publicState.body.vote.winner.movieId).toBe(musicalA._id);

        const resolved = await invokeController(resolveSingAlongVote, adminReq({
            body: { action: 'approve', selectedMovieId: musicalB._id, note: 'Winner print unavailable' },
            params: { voteId },
        }));
        expect(resolved.statusCode).toBe(200);
        expect(resolved.body.vote.status).toBe('approved');
        expect(resolved.body.vote.winningMovieId).toBe(musicalA._id);
        expect(resolved.body.vote.selectedMovieId).toBe(musicalB._id);

        const stored = await SingAlongVote.findById(voteId);
        expect(stored.votes).toHaveLength(3);
    });

    it('requires a reason for rejection and protects theater-admin poll scope', async () => {
        const theaterA = await createTestTheater();
        const theaterB = await createTestTheater({
            name: 'INOX',
            slug: 'inox-mumbai',
            city: 'Mumbai',
            contactEmail: 'inox@example.com',
        });
        await createTestScreen(theaterA._id);
        await createTestScreen(theaterB._id);
        const musicalA = await createTestMovie('musical-a', { genres: [{ name: 'Music' }] });
        const musicalB = await createTestMovie('musical-b', { genres: [{ name: 'Musical' }] });
        const created = await invokeController(createSingAlongVote, adminReq({
            body: { theaterId: theaterA._id.toString(), candidateMovieIds: [musicalA._id, musicalB._id] },
        }));
        const voteId = created.body.vote.voteId.toString();

        const wrongTheaterResolution = await invokeController(resolveSingAlongVote, adminReq({
            role: 'theaterAdmin',
            theaterId: theaterB._id.toString(),
            params: { voteId },
            body: { action: 'reject', note: 'No suitable print' },
        }));
        expect(wrongTheaterResolution.statusCode).toBe(403);

        const missingNote = await invokeController(resolveSingAlongVote, adminReq({
            params: { voteId },
            body: { action: 'reject', note: '  ' },
        }));
        expect(missingNote.statusCode).toBe(400);

        const rejected = await invokeController(resolveSingAlongVote, adminReq({
            params: { voteId },
            body: { action: 'reject', note: 'No lyrics print available' },
        }));
        expect(rejected.statusCode).toBe(200);
        expect(rejected.body.vote.status).toBe('rejected');
    });

    it('requires at least three ballots before approving a winner', async () => {
        const theater = await createTestTheater();
        await createTestScreen(theater._id);
        const musicalA = await createTestMovie('musical-a', { genres: [{ name: 'Music' }] });
        const musicalB = await createTestMovie('musical-b', { genres: [{ name: 'Musical' }] });
        const created = await invokeController(createSingAlongVote, adminReq({
            body: { theaterId: theater._id.toString(), candidateMovieIds: [musicalA._id, musicalB._id] },
        }));

        const result = await invokeController(resolveSingAlongVote, adminReq({
            params: { voteId: created.body.vote.voteId.toString() },
            body: { action: 'approve', selectedMovieId: musicalA._id },
        }));
        expect(result.statusCode).toBe(409);
        expect(result.body.code).toBe('INSUFFICIENT_VOTES');
    });

    it('rejects an active vote without enough unique eligible candidates', async () => {
        const theater = await createTestTheater();
        await createTestScreen(theater._id);
        const musical = await createTestMovie('musical-a', { genres: [{ name: 'Music' }] });

        const result = await invokeController(createSingAlongVote, adminReq({
            body: { theaterId: theater._id.toString(), candidateMovieIds: [musical._id, musical._id] },
        }));
        expect(result.statusCode).toBe(400);
    });
});
