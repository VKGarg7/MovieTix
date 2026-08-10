import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';
import { createTestTheater, createTestMovie } from './helpers/factories.js';

let AnniversarySuggestion, listAnniversarySuggestions, updateAnniversarySuggestionStatus;

beforeAll(async () => {
    await startTestDb();
    ({ default: AnniversarySuggestion } = await import('../models/AnniversarySuggestion.js'));
    ({ listAnniversarySuggestions, updateAnniversarySuggestionStatus } = await import('../controllers/anniversarySuggestionController.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
});

const createSuggestion = async (theaterId, movieId, overrides = {}) => AnniversarySuggestion.create({
    movieId, theaterId, anniversaryYear: 10, anniversaryDate: new Date('2026-09-01'),
    confidence: 'high', rationale: 'Averaged 80% occupancy across 4 past screenings at this theater',
    marketingCopy: 'Celebrate 10 years!',
    ...overrides,
});

describe('updateAnniversarySuggestionStatus', () => {
    it('dismisses a suggestion and it drops out of the default pending list', async () => {
        const theater = await createTestTheater();
        const movie = await createTestMovie();
        const suggestion = await createSuggestion(theater._id, movie._id);

        const dismissReq = createMockReq({
            userId: 'admin-1', adminContext: { role: 'superAdmin', theaterId: null },
            params: { id: suggestion._id.toString() }, body: { status: 'dismissed' },
        });
        const dismissResult = await invokeController(updateAnniversarySuggestionStatus, dismissReq);
        expect(dismissResult.statusCode).toBe(200);
        expect(dismissResult.body.suggestion.status).toBe('dismissed');

        const listReq = createMockReq({
            userId: 'admin-1', adminContext: { role: 'superAdmin', theaterId: null }, query: {},
        });
        const listResult = await invokeController(listAnniversarySuggestions, listReq);
        expect(listResult.body.suggestions).toHaveLength(0);
    });

    it('rejects an invalid status value', async () => {
        const theater = await createTestTheater();
        const movie = await createTestMovie();
        const suggestion = await createSuggestion(theater._id, movie._id);

        const result = await invokeController(updateAnniversarySuggestionStatus, createMockReq({
            userId: 'admin-1', adminContext: { role: 'superAdmin', theaterId: null },
            params: { id: suggestion._id.toString() }, body: { status: 'pending' },
        }));

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('INVALID_INPUT');
    });

    it('a theaterAdmin cannot mutate another theater\'s suggestion', async () => {
        const theaterA = await createTestTheater();
        const theaterB = await createTestTheater({ name: 'Other', slug: 'other-cinema', contactEmail: 'other@example.com' });
        const movie = await createTestMovie();
        const suggestion = await createSuggestion(theaterA._id, movie._id);

        const result = await invokeController(updateAnniversarySuggestionStatus, createMockReq({
            userId: 'admin-2', adminContext: { role: 'theaterAdmin', theaterId: theaterB._id.toString() },
            params: { id: suggestion._id.toString() }, body: { status: 'dismissed' },
        }));

        expect(result.statusCode).toBe(404);
    });
});

describe('listAnniversarySuggestions', () => {
    it('scopes a theaterAdmin to their own theater only', async () => {
        const theaterA = await createTestTheater();
        const theaterB = await createTestTheater({ name: 'Other', slug: 'other-cinema', contactEmail: 'other@example.com' });
        const movie = await createTestMovie();
        await createSuggestion(theaterA._id, movie._id);
        await createSuggestion(theaterB._id, movie._id);

        const result = await invokeController(listAnniversarySuggestions, createMockReq({
            userId: 'admin-1', adminContext: { role: 'theaterAdmin', theaterId: theaterA._id.toString() }, query: {},
        }));

        expect(result.body.suggestions).toHaveLength(1);
        expect(result.body.suggestions[0].theaterId.toString()).toBe(theaterA._id.toString());
    });

    it('a superAdmin without a theaterId param sees suggestions across all theaters', async () => {
        const theaterA = await createTestTheater();
        const theaterB = await createTestTheater({ name: 'Other', slug: 'other-cinema', contactEmail: 'other@example.com' });
        const movie = await createTestMovie();
        await createSuggestion(theaterA._id, movie._id);
        await createSuggestion(theaterB._id, movie._id);

        const result = await invokeController(listAnniversarySuggestions, createMockReq({
            userId: 'admin-1', adminContext: { role: 'superAdmin', theaterId: null }, query: {},
        }));

        expect(result.body.suggestions).toHaveLength(2);
    });
});
