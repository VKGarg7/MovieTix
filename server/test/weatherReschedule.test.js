import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';
import { createTestTheater, createTestScreen, createTestMovie, createTestShow } from './helpers/factories.js';

const getAdvisoriesMock = vi.fn();
const stripeRefundsCreate = vi.fn().mockResolvedValue({ id: 're_weather' });
const seatReleaseState = vi.hoisted(() => ({ fail: false }));
vi.mock('../utils/weatherAdvisory.js', () => ({
    getActiveSevereAdvisories: (...args) => getAdvisoriesMock(...args),
}));

vi.mock('../utils/seatOperations.js', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        releaseSeatsAndNotifyWaitlist: async (...args) => {
            if (seatReleaseState.fail) throw new Error('Simulated seat release failure');
            return actual.releaseSeatsAndNotifyWaitlist(...args);
        },
    };
});

vi.mock('stripe', () => ({
    default: function MockStripe() {
        this.refunds = { create: stripeRefundsCreate };
    },
}));

vi.mock('axios', () => ({
    default: { create: () => ({ get: vi.fn() }) },
}));

let Show, Booking, getRescheduleCandidates, executeReschedule, refundWeatherEligibleBooking, cancelBooking;

beforeAll(async () => {
    await startTestDb();
    ({ default: Show } = await import('../models/Show.js'));
    ({ default: Booking } = await import('../models/Booking.js'));
    ({ getRescheduleCandidates, executeReschedule, refundWeatherEligibleBooking, cancelBooking } =
        await import('../controllers/bookingController.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
    getAdvisoriesMock.mockReset();
    stripeRefundsCreate.mockClear();
    seatReleaseState.fail = false;
});

const createEligibleBooking = async ({ showOverrides = {}, bookingOverrides = {} } = {}) => {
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
        weatherRescheduleEligible: true,
        weatherRescheduleReason: 'Severe Thunderstorm Warning',
        ...bookingOverrides,
    });
    return { theater, screen, movie, show, booking };
};

const req = (overrides) => createMockReq({ userId: 'user-a', ...overrides });

describe('refundWeatherEligibleBooking', () => {
    it('refunds an eligible booking inside the normal cutoff and clears its weather flag', async () => {
        const { show, booking } = await createEligibleBooking({
            showOverrides: { showDateTime: new Date(Date.now() + 30 * 60 * 1000) },
            bookingOverrides: { paymentIntentId: 'pi_weather_test' },
        });

        const result = await invokeController(refundWeatherEligibleBooking, req({
            params: { bookingId: booking._id.toString() },
        }));

        expect(result.statusCode).toBe(200);
        expect(result.body.message).toBe('Weather refund initiated');
        expect(stripeRefundsCreate).toHaveBeenCalledWith({ payment_intent: 'pi_weather_test' });
        const updatedBooking = await Booking.findById(booking._id);
        expect(updatedBooking.status).toBe('cancelled');
        expect(updatedBooking.isPaid).toBe(false);
        expect(updatedBooking.weatherRescheduleEligible).toBe(false);
        expect(Object.keys((await Show.findById(show._id)).occupiedSeats)).not.toContain('A1');
    });

    it('rejects an ineligible booking and leaves normal cancellation cutoffs intact', async () => {
        const { booking } = await createEligibleBooking({
            showOverrides: { showDateTime: new Date(Date.now() + 30 * 60 * 1000) },
            bookingOverrides: { weatherRescheduleEligible: false, paymentIntentId: 'pi_weather_test' },
        });
        const params = { bookingId: booking._id.toString() };

        const weatherResult = await invokeController(refundWeatherEligibleBooking, req({ params }));
        expect(weatherResult.statusCode).toBe(400);
        expect(weatherResult.body.code).toBe('NOT_WEATHER_ELIGIBLE');
        expect(stripeRefundsCreate).not.toHaveBeenCalled();

        const regularResult = await invokeController(cancelBooking, req({ params }));
        expect(regularResult.statusCode).toBe(400);
        expect(regularResult.body.code).toBe('CANCELLATION_WINDOW_PASSED');
        expect(stripeRefundsCreate).not.toHaveBeenCalled();
    });

    it('handles a seat-release failure without leaving the claimed booking untracked', async () => {
        const { show, booking } = await createEligibleBooking({
            bookingOverrides: { paymentIntentId: 'pi_weather_test' },
        });
        seatReleaseState.fail = true;

        const result = await invokeController(refundWeatherEligibleBooking, req({
            params: { bookingId: booking._id.toString() },
        }));

        expect(result.statusCode).toBe(500);
        expect(stripeRefundsCreate).not.toHaveBeenCalled();
        const updatedBooking = await Booking.findById(booking._id);
        expect(updatedBooking.status).toBe('pending-cancellation');
        expect(Object.keys((await Show.findById(show._id)).occupiedSeats)).toContain('A1');
    });
});

describe('getRescheduleCandidates', () => {
    it('returns a fallback:refund signal when no other same-movie show exists in window', async () => {
        const { booking } = await createEligibleBooking();

        const result = await invokeController(getRescheduleCandidates, req({ params: { bookingId: booking._id.toString() } }));

        expect(result.statusCode).toBe(200);
        expect(result.body.candidates).toEqual([]);
        expect(result.body.fallback).toBe('refund');
    });

    it('lists a same-movie show within 7 days with enough free seats', async () => {
        const { screen, movie, booking } = await createEligibleBooking();
        const otherShow = await createTestShow(movie._id, screen._id, {
            showDateTime: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        });

        const result = await invokeController(getRescheduleCandidates, req({ params: { bookingId: booking._id.toString() } }));

        expect(result.statusCode).toBe(200);
        expect(result.body.candidates).toHaveLength(1);
        expect(result.body.candidates[0].showId).toBe(otherShow._id.toString());
        expect(result.body.fallback).toBeUndefined();
    });

    it('excludes candidate shows more than 7 days out', async () => {
        const { screen, movie, booking } = await createEligibleBooking();
        await createTestShow(movie._id, screen._id, {
            showDateTime: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
        });

        const result = await invokeController(getRescheduleCandidates, req({ params: { bookingId: booking._id.toString() } }));

        expect(result.body.candidates).toEqual([]);
        expect(result.body.fallback).toBe('refund');
    });

    it('rejects a booking that is not weather-eligible', async () => {
        const { booking } = await createEligibleBooking({ bookingOverrides: { weatherRescheduleEligible: false } });

        const result = await invokeController(getRescheduleCandidates, req({ params: { bookingId: booking._id.toString() } }));

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('NOT_WEATHER_ELIGIBLE');
    });
});

describe('executeReschedule', () => {
    it('moves the booking to the new show, claiming seats there and releasing the old ones, bypassing the cutoff window', async () => {
        const { screen, movie, show, booking } = await createEligibleBooking({
            showOverrides: { showDateTime: new Date(Date.now() + 30 * 60 * 1000) },
        });
        const newShow = await createTestShow(movie._id, screen._id, {
            showDateTime: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        });

        const result = await invokeController(executeReschedule, req({
            params: { bookingId: booking._id.toString() },
            body: { newShowId: newShow._id.toString() },
        }));

        expect(result.statusCode).toBe(200);
        expect(result.body.success).toBe(true);

        const updatedBooking = await Booking.findById(booking._id);
        expect(updatedBooking.show).toBe(newShow._id.toString());
        expect(updatedBooking.bookedSeats).toEqual(['A1']);
        expect(updatedBooking.weatherRescheduleEligible).toBe(false);
        expect(updatedBooking.weatherRescheduledFrom).toBe(show._id.toString());
        expect(updatedBooking.weatherRescheduledAt).toBeTruthy();

        const updatedOldShow = await Show.findById(show._id);
        expect(Object.keys(updatedOldShow.occupiedSeats)).not.toContain('A1');

        const updatedNewShow = await Show.findById(newShow._id);
        expect(updatedNewShow.occupiedSeats.A1).toBe('user-a');
    });

    it('rejects rescheduling a non-eligible booking', async () => {
        const { screen, movie, booking } = await createEligibleBooking({ bookingOverrides: { weatherRescheduleEligible: false } });
        const newShow = await createTestShow(movie._id, screen._id, {
            showDateTime: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        });

        const result = await invokeController(executeReschedule, req({
            params: { bookingId: booking._id.toString() },
            body: { newShowId: newShow._id.toString() },
        }));

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('NOT_WEATHER_ELIGIBLE');
    });

    it('rejects a target show that is not within the 7-day window', async () => {
        const { screen, movie, booking } = await createEligibleBooking();
        const farShow = await createTestShow(movie._id, screen._id, {
            showDateTime: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
        });

        const result = await invokeController(executeReschedule, req({
            params: { bookingId: booking._id.toString() },
            body: { newShowId: farShow._id.toString() },
        }));

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('INVALID_RESCHEDULE_TARGET');
    });

    it('only lets one of two concurrent reschedules onto the same single free seat succeed', async () => {
        const { screen, movie, booking: bookingA } = await createEligibleBooking();
        const bookingB = await Booking.create({
            user: 'user-b',
            show: bookingA.show,
            amount: 200,
            bookedSeats: ['A2'],
            isPaid: true,
            status: 'confirmed',
            weatherRescheduleEligible: true,
        });
        const occupied = {};
        for (let i = 1; i <= 9; i++) occupied[`A${i}`] = 'someone';
        delete occupied.A5;
        const newShow = await createTestShow(movie._id, screen._id, {
            showDateTime: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
            occupiedSeats: occupied,
        });

        const [resultA, resultB] = await Promise.all([
            invokeController(executeReschedule, req({
                userId: 'user-a',
                params: { bookingId: bookingA._id.toString() },
                body: { newShowId: newShow._id.toString() },
            })),
            invokeController(executeReschedule, req({
                userId: 'user-b',
                params: { bookingId: bookingB._id.toString() },
                body: { newShowId: newShow._id.toString() },
            })),
        ]);

        const statusCodes = [resultA.statusCode, resultB.statusCode].sort();
        expect(statusCodes).toEqual([200, 409]);

        const updatedNewShow = await Show.findById(newShow._id);
        expect(updatedNewShow.occupiedSeats.A5).toBeTruthy();
    });
});
