import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';

const { runBookingCheckoutMock } = vi.hoisted(() => ({
    runBookingCheckoutMock: vi.fn(),
}));

vi.mock('../controllers/bookingController.js', () => ({
    runBookingCheckout: runBookingCheckoutMock,
    MAX_SEATS_PER_BOOKING: 5,
}));

vi.mock('../inngest/index.js', () => ({
    inngest: { send: vi.fn().mockResolvedValue(undefined) },
}));

let Booking, GroupBooking, PointsTransaction, User;
let claimGroupSeats, awardFirstTimerBonusForPaidBooking, getFirstTimerBonusAtClaim, reverseFirstTimerBonusForBooking;

beforeAll(async () => {
    await startTestDb();
    ({ default: Booking } = await import('../models/Booking.js'));
    ({ default: GroupBooking } = await import('../models/GroupBooking.js'));
    ({ default: PointsTransaction } = await import('../models/PointsTransaction.js'));
    ({ default: User } = await import('../models/User.js'));
    ({ claimGroupSeats } = await import('../controllers/groupBookingController.js'));
    ({
        awardFirstTimerBonusForPaidBooking,
        getFirstTimerBonusAtClaim,
        reverseFirstTimerBonusForBooking,
    } = await import('../utils/firstTimerBonus.js'));
    await PointsTransaction.init();
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
    runBookingCheckoutMock.mockReset();
});

const createUser = (userId, name = 'Aditi') => User.create({
    _id: userId,
    name,
    email: `${userId}@example.com`,
    image: 'https://example.com/avatar.png',
});

const createGroup = (organizerId, claimantSeat = 'A1') => GroupBooking.create({
    organizerId,
    show: new mongoose.Types.ObjectId().toString(),
    seatBlock: [claimantSeat],
    claims: [{ seat: claimantSeat }],
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
});

const claimReq = (groupId, userId, seat = 'A1') => createMockReq({
    userId,
    params: { groupId: groupId.toString() },
    body: { selectedSeats: [seat] },
    headers: { origin: 'http://localhost:5173' },
});

const mockPaidCheckout = () => runBookingCheckoutMock.mockImplementation(async ({
    userId, showId, selectedSeats, extraBookingFields,
}) => ({
    booking: await Booking.create({
        user: userId,
        show: showId,
        amount: 200,
        bookedSeats: selectedSeats,
        isPaid: true,
        status: 'confirmed',
        ...extraBookingFields,
    }),
    session: null,
}));

describe('first-timer bonus eligibility at claim time', () => {
    it('qualifies an existing account with no prior booking records', async () => {
        await createUser('organizer-1', 'Organizer');
        await createUser('claimant-1', 'Aditi');

        const eligibility = await getFirstTimerBonusAtClaim('claimant-1', 'organizer-1');

        expect(eligibility).toEqual({
            eligibleAtClaim: true,
            organizerUserId: 'organizer-1',
            claimantName: 'Aditi',
        });
    });

    it('does not qualify a claimant with prior booking history or the organizer claiming their own seat', async () => {
        await createUser('organizer-1', 'Organizer');
        await createUser('claimant-1', 'Aditi');
        await Booking.create({
            user: 'claimant-1',
            show: new mongoose.Types.ObjectId().toString(),
            amount: 200,
            bookedSeats: ['A1'],
            status: 'cancelled',
        });

        await expect(getFirstTimerBonusAtClaim('claimant-1', 'organizer-1')).resolves.toBeNull();
        await expect(getFirstTimerBonusAtClaim('organizer-1', 'organizer-1')).resolves.toBeNull();
    });

    it('awards once after a paid group claim and records the named reason in the organizer ledger', async () => {
        await createUser('organizer-1', 'Organizer');
        await createUser('claimant-1', 'Aditi');
        const group = await createGroup('organizer-1');
        mockPaidCheckout();

        const result = await invokeController(claimGroupSeats, claimReq(group._id, 'claimant-1'));

        expect(result.statusCode).toBe(200);
        expect(result.body.isPaid).toBe(true);
        expect(result.body.url).toBeNull();
        const transactions = await PointsTransaction.find({ user: 'organizer-1' });
        expect(transactions).toHaveLength(1);
        expect(transactions[0]).toMatchObject({
            delta: 100,
            reason: 'first_timer_bonus',
            description: "First-timer bonus · Aditi's first booking",
            firstTimerClaimant: 'claimant-1',
        });

        const createdBooking = await Booking.findById(transactions[0].booking);
        expect(await awardFirstTimerBonusForPaidBooking(createdBooking)).toBe(false);
        expect(await PointsTransaction.countDocuments({ user: 'organizer-1' })).toBe(1);
    });

    it('does not award an existing user who claims through a group booking', async () => {
        await createUser('organizer-1', 'Organizer');
        await createUser('claimant-1', 'Aditi');
        await Booking.create({
            user: 'claimant-1',
            show: new mongoose.Types.ObjectId().toString(),
            amount: 200,
            bookedSeats: ['A1'],
            status: 'cancelled',
        });
        const group = await createGroup('organizer-1');
        mockPaidCheckout();

        const result = await invokeController(claimGroupSeats, claimReq(group._id, 'claimant-1'));

        expect(result.statusCode).toBe(200);
        expect(await PointsTransaction.countDocuments({ reason: 'first_timer_bonus' })).toBe(0);
    });

    it('reverses the organizer bonus only once when the associated booking is cancelled', async () => {
        await createUser('organizer-1', 'Organizer');
        await createUser('claimant-1', 'Aditi');
        const booking = await Booking.create({
            user: 'claimant-1',
            show: new mongoose.Types.ObjectId().toString(),
            amount: 200,
            bookedSeats: ['A1'],
            isPaid: true,
            status: 'confirmed',
            firstTimerBonus: {
                eligibleAtClaim: true,
                organizerUserId: 'organizer-1',
                claimantName: 'Aditi',
            },
        });

        expect(await awardFirstTimerBonusForPaidBooking(booking)).toBe(true);
        expect(await reverseFirstTimerBonusForBooking(booking._id.toString())).toBe(true);
        expect(await reverseFirstTimerBonusForBooking(booking._id.toString())).toBe(false);

        const transactions = await PointsTransaction.find({ user: 'organizer-1' }).sort({ delta: -1 });
        expect(transactions).toHaveLength(2);
        expect(transactions.map(transaction => transaction.delta)).toEqual([100, -100]);
        expect(transactions[1].description).toBe("First-timer bonus reversed · Aditi's first booking");
    });

    it('does not award before a booking is paid', async () => {
        const booking = {
            _id: new mongoose.Types.ObjectId(),
            user: 'claimant-1',
            isPaid: false,
            status: 'pending',
            firstTimerBonus: {
                eligibleAtClaim: true,
                organizerUserId: 'organizer-1',
                claimantName: 'Aditi',
            },
        };

        expect(await awardFirstTimerBonusForPaidBooking(booking)).toBe(false);
        expect(await PointsTransaction.countDocuments()).toBe(0);
    });
});
