import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';

let SubProfile, debitWalletAtomic, refundWalletAtomic;

beforeAll(async () => {
    await startTestDb();
    ({ default: SubProfile } = await import('../models/SubProfile.js'));
    ({ debitWalletAtomic, refundWalletAtomic } = await import('../utils/walletPricing.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
});

describe('debitWalletAtomic', () => {
    it('debits the wallet when balance is sufficient', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'p1', name: 'Kid', walletBalance: 20 });

        const updated = await debitWalletAtomic(subProfile._id, 15);
        expect(updated.walletBalance).toBe(5);
    });

    it('throws WALLET_INSUFFICIENT when balance is too low', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'p1', name: 'Kid', walletBalance: 10 });

        await expect(debitWalletAtomic(subProfile._id, 15)).rejects.toMatchObject({ code: 'WALLET_INSUFFICIENT' });

        const reloaded = await SubProfile.findById(subProfile._id);
        expect(reloaded.walletBalance).toBe(10);
    });

    it('throws WALLET_INSUFFICIENT when the wallet is frozen, even with enough balance', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'p1', name: 'Kid', walletBalance: 50, isFrozen: true });

        await expect(debitWalletAtomic(subProfile._id, 15)).rejects.toMatchObject({ code: 'WALLET_INSUFFICIENT' });
    });

    it('enforces the current monthly cap and resets spend in a new UTC month', async () => {
        const currentMonth = new Date().toISOString().slice(0, 7);
        const subProfile = await SubProfile.create({
            parentUserId: 'p1', name: 'Kid', walletBalance: 50,
            monthlySpendLimit: 20, monthlySpendAmount: 15,
            monthlySpendPeriod: currentMonth,
        });

        await expect(debitWalletAtomic(subProfile._id, 6))
            .rejects.toMatchObject({ code: 'WALLET_ALLOWANCE_EXCEEDED' });

        const previousMonth = new Date();
        previousMonth.setUTCMonth(previousMonth.getUTCMonth() - 1);
        await SubProfile.updateOne(
            { _id: subProfile._id },
            { $set: { monthlySpendPeriod: previousMonth.toISOString().slice(0, 7), monthlySpendAmount: 19 } }
        );

        const updated = await debitWalletAtomic(subProfile._id, 6);
        expect(updated.monthlySpendAmount).toBe(6);
        expect(updated.monthlySpendPeriod).toBe(currentMonth);
    });

    it('only allows one of two concurrent debits to succeed when balance covers only one', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'p1', name: 'Kid', walletBalance: 20 });

        const results = await Promise.allSettled([
            debitWalletAtomic(subProfile._id, 15),
            debitWalletAtomic(subProfile._id, 15),
        ]);

        const fulfilled = results.filter(r => r.status === 'fulfilled');
        const rejected = results.filter(r => r.status === 'rejected');
        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(1);

        const reloaded = await SubProfile.findById(subProfile._id);
        expect(reloaded.walletBalance).toBe(5);
    });
});

describe('refundWalletAtomic', () => {
    it('adds the amount back to the wallet', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'p1', name: 'Kid', walletBalance: 5 });

        await refundWalletAtomic(subProfile._id, 15);

        const reloaded = await SubProfile.findById(subProfile._id);
        expect(reloaded.walletBalance).toBe(20);
    });

    it('is a no-op when amount is falsy', async () => {
        const subProfile = await SubProfile.create({ parentUserId: 'p1', name: 'Kid', walletBalance: 5 });

        await refundWalletAtomic(subProfile._id, 0);

        const reloaded = await SubProfile.findById(subProfile._id);
        expect(reloaded.walletBalance).toBe(5);
    });
});
