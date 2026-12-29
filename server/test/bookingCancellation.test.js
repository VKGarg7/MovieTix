import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';
import { createTestTheater, createTestScreen, createTestMovie, createTestShow } from './helpers/factories.js';

const refundsCreate = vi.fn();
vi.mock('stripe', () => {
    function MockStripe() {
        this.refunds = { create: (...args) => refundsCreate(...args) };
    }
    return { default: MockStripe };
});

let Show, Booking, SubProfile, getCurrentSpendPeriod, cancelBooking, invokeTicketProtection;

beforeAll(async () => {
    await startTestDb();
    ({ default: Show } = await import('../models/Show.js'));
    ({ default: Booking } = await import('../models/Booking.js'));
    ({ default: SubProfile } = await import('../models/SubProfile.js'));
    ({ getCurrentSpendPeriod } = await import('../utils/walletPricing.js'));
    ({ cancelBooking, invokeTicketProtection } = await import('../controllers/bookingController.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
    refundsCreate.mockReset();
});


const createPaidBooking = async ({ showOverrides = {}, bookingOverrides = {} } = {}) => {
    const theater = await createTestTheater();
    const screen = await createTestScreen(theater._id);
    const movie = await createTestMovie();
    const show = await createTestShow(movie._id, screen._id, {
        showDateTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
        occupiedSeats: { A1: 'user-a' },
        ...showOverrides,
    });
    const booking = await Booking.create({
        user: 'user-a',
        show: show._id.toString(),
        amount: 200,
        bookedSeats: ['A1'],
        isPaid: true,
        status: 'confirmed',
        paymentIntentId: 'pi_test_123',
        ...bookingOverrides,
    });
    return { theater, screen, movie, show, booking };
};

const cancelReq = ({ userId, bookingId }) =>
    createMockReq({ userId, params: { bookingId } });

describe('cancelBooking', () => {
    it('cancels a paid booking, refunds via Stripe, and releases the seat', async () => {
        refundsCreate.mockResolvedValue({ id: 're_test_1' });
        const { show, booking } = await createPaidBooking();

        const result = await invokeController(cancelBooking, cancelReq({ userId: 'user-a', bookingId: booking._id.toString() }));

        expect(result.statusCode).toBe(200);
        expect(result.body.success).toBe(true);
        expect(refundsCreate).toHaveBeenCalledWith({ payment_intent: 'pi_test_123' });

        const updatedBooking = await Booking.findById(booking._id);
        expect(updatedBooking.status).toBe('cancelled');
        expect(updatedBooking.isPaid).toBe(false);

        const updatedShow = await Show.findById(show._id);
        expect(Object.keys(updatedShow.occupiedSeats)).not.toContain('A1');
    });

    it('rejects cancelling someone else\'s booking with a 404 (no ownership leak)', async () => {
        const { booking } = await createPaidBooking();

        const result = await invokeController(cancelBooking, cancelReq({ userId: 'someone-else', bookingId: booking._id.toString() }));

        expect(result.statusCode).toBe(404);
        expect(result.body.code).toBe('BOOKING_NOT_FOUND');
        expect(refundsCreate).not.toHaveBeenCalled();
    });

    it('rejects cancelling within the theater\'s cancellation window', async () => {
        const { booking } = await createPaidBooking({
            showOverrides: { showDateTime: new Date(Date.now() + 60 * 60 * 1000) }, // 1h out, cutoff is 2h
        });

        const result = await invokeController(cancelBooking, cancelReq({ userId: 'user-a', bookingId: booking._id.toString() }));

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('CANCELLATION_WINDOW_PASSED');
        expect(refundsCreate).not.toHaveBeenCalled();

        const updatedBooking = await Booking.findById(booking._id);
        expect(updatedBooking.status).toBe('confirmed');
    });

    it('rejects cancelling an already-cancelled booking', async () => {
        const { booking } = await createPaidBooking({ bookingOverrides: { status: 'cancelled', isPaid: false } });

        const result = await invokeController(cancelBooking, cancelReq({ userId: 'user-a', bookingId: booking._id.toString() }));

        expect(result.statusCode).toBe(409);
        expect(result.body.code).toBe('ALREADY_CANCELLED');
    });

    it('rejects cancelling an unpaid booking', async () => {
        const { booking } = await createPaidBooking({ bookingOverrides: { isPaid: false, status: 'pending', paymentIntentId: undefined } });

        const result = await invokeController(cancelBooking, cancelReq({ userId: 'user-a', bookingId: booking._id.toString() }));

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('BOOKING_NOT_PAID');
    });

    it('re-occupies the seat and marks pending-cancellation when the Stripe refund fails, instead of leaving an inconsistent state', async () => {
        refundsCreate.mockRejectedValue(Object.assign(new Error('card issuer declined refund'), { type: 'StripeError' }));
        const { show, booking } = await createPaidBooking();

        const result = await invokeController(cancelBooking, cancelReq({ userId: 'user-a', bookingId: booking._id.toString() }));

        expect(result.statusCode).toBe(502);
        expect(result.body.code).toBe('STRIPE_ERROR');

        const updatedBooking = await Booking.findById(booking._id);
        expect(updatedBooking.status).toBe('pending-cancellation');
        expect(updatedBooking.isPaid).toBe(true);

        const updatedShow = await Show.findById(show._id);
        expect(updatedShow.occupiedSeats.A1).toBe('user-a');
    });

    it('rejects cancelling a booking that is already pending-cancellation', async () => {
        const { booking } = await createPaidBooking({ bookingOverrides: { status: 'pending-cancellation' } });

        const result = await invokeController(cancelBooking, cancelReq({ userId: 'user-a', bookingId: booking._id.toString() }));

        expect(result.statusCode).toBe(409);
        expect(result.body.code).toBe('CANCELLATION_PENDING');
        expect(refundsCreate).not.toHaveBeenCalled();
    });

    it('honors a theater-specific cancellation cutoff instead of the 2-hour default', async () => {
        refundsCreate.mockResolvedValue({ id: 're_test_2' });
        const theater = await createTestTheater({ name: 'Strict Cinema', slug: 'strict-cinema', contactEmail: 'strict@example.com', cancellationPolicy: { cutoffHoursBeforeShow: 6 } });
        const screen = await createTestScreen(theater._id);
        const movie = await createTestMovie();
        const show = await createTestShow(movie._id, screen._id, {
            showDateTime: new Date(Date.now() + 4 * 60 * 60 * 1000),
            occupiedSeats: { A1: 'user-a' },
        });
        const booking = await Booking.create({
            user: 'user-a', show: show._id.toString(), amount: 200, bookedSeats: ['A1'],
            isPaid: true, status: 'confirmed', paymentIntentId: 'pi_test_456',
        });

        const result = await invokeController(cancelBooking, cancelReq({ userId: 'user-a', bookingId: booking._id.toString() }));

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('CANCELLATION_WINDOW_PASSED');
    });

    it('refunds the protected ticket amount before showtime while retaining the fee', async () => {
        refundsCreate.mockResolvedValue({ id: 're_protected' });
        const { show, booking } = await createPaidBooking({
            showOverrides: { showDateTime: new Date(Date.now() + 30 * 60 * 1000) },
            bookingOverrides: {
                amount: 216,
                ticketProtection: { purchased: true, feeAmount: 16, feeCollected: true },
            },
        });

        const result = await invokeController(invokeTicketProtection, createMockReq({
            userId: 'user-a',
            params: { bookingId: booking._id.toString() },
            body: { action: 'refund', reason: 'illness' },
        }));

        expect(result.statusCode).toBe(200);
        expect(refundsCreate).toHaveBeenCalledWith({ payment_intent: 'pi_test_123', amount: 20000 });
        const updatedBooking = await Booking.findById(booking._id);
        expect(updatedBooking.status).toBe('cancelled');
        expect(updatedBooking.ticketProtection).toMatchObject({
            purchased: true,
            feeAmount: 16,
            feeRefunded: false,
            action: 'refund',
            reason: 'illness',
            reviewFlag: false,
        });
        expect(Object.keys((await Show.findById(show._id)).occupiedSeats)).not.toContain('A1');
    });

    it('does not request an invalid zero-amount Stripe refund when only the protection fee was paid', async () => {
        const { booking } = await createPaidBooking({
            showOverrides: { showDateTime: new Date(Date.now() + 30 * 60 * 1000) },
            bookingOverrides: {
                amount: 16,
                ticketProtection: { purchased: true, feeAmount: 16, feeCollected: true },
            },
        });

        const result = await invokeController(invokeTicketProtection, createMockReq({
            userId: 'user-a',
            params: { bookingId: booking._id.toString() },
            body: { action: 'refund', reason: 'other' },
        }));

        expect(result.statusCode).toBe(200);
        expect(refundsCreate).not.toHaveBeenCalled();
        expect((await Booking.findById(booking._id)).status).toBe('cancelled');
    });

    it('keeps the protection fee in the sub-profile wallet after a protected refund', async () => {
        const profile = await SubProfile.create({
            parentUserId: 'user-a',
            name: 'Teen',
            walletBalance: 0,
            monthlySpendAmount: 216,
            monthlySpendPeriod: getCurrentSpendPeriod(),
        });
        const { booking } = await createPaidBooking({
            showOverrides: { showDateTime: new Date(Date.now() + 30 * 60 * 1000) },
            bookingOverrides: {
                amount: 216,
                paymentIntentId: undefined,
                bookedAsSubProfile: profile._id,
                ticketProtection: { purchased: true, feeAmount: 16, feeCollected: true },
            },
        });

        const result = await invokeController(invokeTicketProtection, createMockReq({
            userId: 'user-a',
            params: { bookingId: booking._id.toString() },
            body: { action: 'refund', reason: 'work-emergency' },
        }));

        expect(result.statusCode).toBe(200);
        const updatedProfile = await SubProfile.findById(profile._id);
        expect(updatedProfile.walletBalance).toBe(200);
        expect(updatedProfile.monthlySpendAmount).toBe(16);
        expect(refundsCreate).not.toHaveBeenCalled();
    });

    it('refunds the protection fee on an ordinary cancellation before it is invoked', async () => {
        refundsCreate.mockResolvedValue({ id: 're_regular' });
        const { booking } = await createPaidBooking({
            bookingOverrides: {
                amount: 216,
                ticketProtection: { purchased: true, feeAmount: 16, feeCollected: true },
            },
        });

        const result = await invokeController(cancelBooking, cancelReq({
            userId: 'user-a',
            bookingId: booking._id.toString(),
        }));

        expect(result.statusCode).toBe(200);
        expect(refundsCreate).toHaveBeenCalledWith({ payment_intent: 'pi_test_123' });
        expect((await Booking.findById(booking._id)).ticketProtection.feeRefunded).toBe(true);
    });

    it('reschedules a protected booking and soft-flags the third invocation in the last ten bookings', async () => {
        const { screen, movie, booking } = await createPaidBooking({
            showOverrides: { showDateTime: new Date(Date.now() + 30 * 60 * 1000) },
            bookingOverrides: {
                amount: 216,
                ticketProtection: { purchased: true, feeAmount: 16, feeCollected: true },
            },
        });
        const invokedAt = new Date(Date.now() - 60 * 60 * 1000);
        await Booking.create([
            {
                user: 'user-a',
                show: booking.show,
                amount: 100,
                bookedSeats: ['A2'],
                status: 'cancelled',
                ticketProtection: { purchased: true, feeAmount: 8, feeCollected: true, invokedAt, action: 'refund' },
            },
            {
                user: 'user-a',
                show: booking.show,
                amount: 100,
                bookedSeats: ['A3'],
                status: 'confirmed',
                isPaid: true,
                ticketProtection: { purchased: true, feeAmount: 8, feeCollected: true, invokedAt, action: 'reschedule' },
            },
        ]);
        const targetShow = await createTestShow(movie._id, screen._id, {
            showDateTime: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        });

        const result = await invokeController(invokeTicketProtection, createMockReq({
            userId: 'user-a',
            params: { bookingId: booking._id.toString() },
            body: { action: 'reschedule', reason: 'transit-failure', newShowId: targetShow._id.toString() },
        }));

        expect(result.statusCode).toBe(200);
        const updatedBooking = await Booking.findById(booking._id);
        expect(updatedBooking.show).toBe(targetShow._id.toString());
        expect(updatedBooking.status).toBe('confirmed');
        expect(updatedBooking.ticketProtection).toMatchObject({
            purchased: true,
            feeAmount: 16,
            feeRefunded: false,
            action: 'reschedule',
            reason: 'transit-failure',
            reviewFlag: true,
        });
        expect(updatedBooking.ticketProtection.reviewFlaggedAt).toBeTruthy();
        expect(Object.keys((await Show.findById(booking.show)).occupiedSeats)).not.toContain('A1');

        const cancelResult = await invokeController(cancelBooking, cancelReq({
            userId: 'user-a',
            bookingId: booking._id.toString(),
        }));
        expect(cancelResult.statusCode).toBe(200);
        expect(refundsCreate).toHaveBeenCalledWith({ payment_intent: 'pi_test_123', amount: 20000 });
        expect((await Booking.findById(booking._id)).ticketProtection.feeRefunded).toBe(false);
    });
});
