import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';

const checkoutSessionsCreate = vi.fn().mockResolvedValue({
    url: 'https://checkout.stripe.com/test-session',
});

vi.mock('stripe', () => {
    function MockStripe() {
        this.checkout = { sessions: { create: checkoutSessionsCreate } };
    }
    return { default: MockStripe };
});

let SubProfile, createSubProfile, listSubProfiles, updateContentFilter, topUpWallet, setFrozen, setMonthlySpendLimit, resolveActingProfile;

beforeAll(async () => {
    await startTestDb();
    ({ default: SubProfile } = await import('../models/SubProfile.js'));
    ({ createSubProfile, listSubProfiles, updateContentFilter, topUpWallet, setFrozen, setMonthlySpendLimit } = await import('../controllers/subProfileController.js'));
    ({ resolveActingProfile } = await import('../middleware/actingProfile.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
});

describe('createSubProfile', () => {
    it('creates a sub-profile scoped to the caller', async () => {
        const req = createMockReq({ userId: 'parent-1', body: { name: 'Kid A' } });

        const result = await invokeController(createSubProfile, req);
        expect(result.statusCode).toBe(200);
        expect(result.body.subProfile.parentUserId).toBe('parent-1');
        expect(result.body.subProfile.walletBalance).toBe(0);
    });

    it('rejects a missing name', async () => {
        const req = createMockReq({ userId: 'parent-1', body: {} });
        const result = await invokeController(createSubProfile, req);
        expect(result.statusCode).toBe(400);
    });
});

describe('listSubProfiles', () => {
    it('only lists sub-profiles owned by the caller', async () => {
        await SubProfile.create({ parentUserId: 'parent-1', name: 'Kid A' });
        await SubProfile.create({ parentUserId: 'parent-2', name: 'Kid B' });

        const req = createMockReq({ userId: 'parent-1' });
        const result = await invokeController(listSubProfiles, req);

        expect(result.body.subProfiles).toHaveLength(1);
        expect(result.body.subProfiles[0].name).toBe('Kid A');
    });
});

describe('topUpWallet', () => {
    it('starts a Stripe checkout session and does not credit the balance yet', async () => {
        checkoutSessionsCreate.mockClear();
        const subProfile = await SubProfile.create({ parentUserId: 'parent-1', name: 'Kid A', walletBalance: 10 });

        const req = createMockReq({
            userId: 'parent-1', params: { id: subProfile._id.toString() }, body: { amount: 20 },
            headers: { origin: 'http://localhost:5173' },
        });
        const result = await invokeController(topUpWallet, req);

        expect(result.statusCode).toBe(200);
        expect(result.body.url).toBe('https://checkout.stripe.com/test-session');
        expect(checkoutSessionsCreate).toHaveBeenCalledTimes(1);
        const sessionArgs = checkoutSessionsCreate.mock.calls[0][0];
        expect(sessionArgs.metadata).toMatchObject({
            mode: 'wallet_topup', subProfileId: subProfile._id.toString(), amount: '20', parentUserId: 'parent-1',
        });

        const reloaded = await SubProfile.findById(subProfile._id);
        expect(reloaded.walletBalance).toBe(10);
    });

    it('rejects a top-up on a sub-profile not owned by the caller', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'parent-2', name: 'Kid B', walletBalance: 10 });

        const req = createMockReq({ userId: 'parent-1', params: { id: subProfile._id.toString() }, body: { amount: 20 } });
        const result = await invokeController(topUpWallet, req);

        expect(result.statusCode).toBe(404);
    });

    it('rejects an amount below the minimum', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'parent-1', name: 'Kid A' });
        const req = createMockReq({ userId: 'parent-1', params: { id: subProfile._id.toString() }, body: { amount: 1 } });
        const result = await invokeController(topUpWallet, req);
        expect(result.statusCode).toBe(400);
    });

    it('rejects a non-positive amount', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'parent-1', name: 'Kid A' });
        const req = createMockReq({ userId: 'parent-1', params: { id: subProfile._id.toString() }, body: { amount: -5 } });
        const result = await invokeController(topUpWallet, req);
        expect(result.statusCode).toBe(400);
    });

    it('rejects an amount above the maximum', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'parent-1', name: 'Kid A' });
        const req = createMockReq({ userId: 'parent-1', params: { id: subProfile._id.toString() }, body: { amount: 2000 } });
        const result = await invokeController(topUpWallet, req);
        expect(result.statusCode).toBe(400);
    });
});

describe('setFrozen', () => {
    it('freezes and unfreezes a sub-profile wallet', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'parent-1', name: 'Kid A' });

        const freezeReq = createMockReq({ userId: 'parent-1', params: { id: subProfile._id.toString() }, body: { isFrozen: true } });
        const freezeResult = await invokeController(setFrozen, freezeReq);
        expect(freezeResult.body.subProfile.isFrozen).toBe(true);

        const unfreezeReq = createMockReq({ userId: 'parent-1', params: { id: subProfile._id.toString() }, body: { isFrozen: false } });
        const unfreezeResult = await invokeController(setFrozen, unfreezeReq);
        expect(unfreezeResult.body.subProfile.isFrozen).toBe(false);
    });
});

describe('setMonthlySpendLimit', () => {
    it('sets and clears a monthly cap for an owned sub-profile', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'parent-1', name: 'Kid A' });
        const params = { id: subProfile._id.toString() };

        const setResult = await invokeController(setMonthlySpendLimit, createMockReq({
            userId: 'parent-1', params, body: { monthlySpendLimit: 50 },
        }));
        expect(setResult.statusCode).toBe(200);
        expect(setResult.body.subProfile.monthlySpendLimit).toBe(50);

        const clearResult = await invokeController(setMonthlySpendLimit, createMockReq({
            userId: 'parent-1', params, body: { monthlySpendLimit: null },
        }));
        expect(clearResult.statusCode).toBe(200);
        expect(clearResult.body.subProfile.monthlySpendLimit).toBeNull();
    });

    it('rejects invalid caps and profiles owned by another parent', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'parent-2', name: 'Kid B' });

        const invalidResult = await invokeController(setMonthlySpendLimit, createMockReq({
            userId: 'parent-1', params: { id: subProfile._id.toString() }, body: { monthlySpendLimit: -1 },
        }));
        expect(invalidResult.statusCode).toBe(400);

        const ownershipResult = await invokeController(setMonthlySpendLimit, createMockReq({
            userId: 'parent-1', params: { id: subProfile._id.toString() }, body: { monthlySpendLimit: 50 },
        }));
        expect(ownershipResult.statusCode).toBe(404);
    });
});

describe('updateContentFilter', () => {
    it('updates the content filter without touching bookings', async () => {
        const subProfile = await SubProfile.create({
            parentUserId: 'parent-1', name: 'Kid A',
            contentFilter: { mode: 'block', genres: ['Horror'] },
        });

        const req = createMockReq({
            userId: 'parent-1', params: { id: subProfile._id.toString() },
            body: { contentFilter: { genres: ['Horror', 'Thriller'] } },
        });
        const result = await invokeController(updateContentFilter, req);

        expect(result.statusCode).toBe(200);
        expect(result.body.subProfile.contentFilter.genres).toEqual(['Horror', 'Thriller']);
        expect(result.body.subProfile.contentFilter.mode).toBe('block');
    });
});

describe('resolveActingProfile middleware', () => {
    it('sets req.actingProfile to parent when no header is present', async () => {
        const req = createMockReq({ userId: 'parent-1' });
        let nextCalled = false;
        await resolveActingProfile(req, {}, (err) => { if (!err) nextCalled = true; });

        expect(nextCalled).toBe(true);
        expect(req.actingProfile).toEqual({ type: 'parent' });
    });

    it('resolves a sub-profile owned by the caller', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'parent-1', name: 'Kid A' });
        const req = createMockReq({ userId: 'parent-1', headers: { 'x-acting-profile': subProfile._id.toString() } });

        let nextCalled = false;
        await resolveActingProfile(req, {}, (err) => { if (!err) nextCalled = true; });

        expect(nextCalled).toBe(true);
        expect(req.actingProfile.type).toBe('sub');
        expect(req.actingProfile.subProfileId).toBe(subProfile._id.toString());
    });

    it('rejects a sub-profile id not owned by the caller (spoofed acting profile)', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'someone-else', name: 'Kid A' });
        const req = createMockReq({ userId: 'parent-1', headers: { 'x-acting-profile': subProfile._id.toString() } });

        let forwardedError = null;
        await resolveActingProfile(req, {}, (err) => { forwardedError = err; });

        expect(forwardedError).toBeTruthy();
        expect(forwardedError.code).toBe('NOT_AUTHORIZED');
    });
});
