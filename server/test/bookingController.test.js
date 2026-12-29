import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';

const checkoutSessionsCreate = vi.hoisted(() => vi.fn().mockResolvedValue({
    url: 'https://checkout.stripe.com/test-session',
}));
vi.mock('stripe', () => {
    function MockStripe() {
        this.checkout = { sessions: { create: checkoutSessionsCreate } };
    }
    return { default: MockStripe };
});

vi.mock('../inngest/index.js', () => ({
    inngest: { send: vi.fn().mockResolvedValue(undefined) },
}));

let Show, Booking, Movie, Theater, Screen, createBooking;

beforeAll(async () => {
    await startTestDb();
    ({ default: Show } = await import('../models/Show.js'));
    ({ default: Booking } = await import('../models/Booking.js'));
    ({ default: Movie } = await import('../models/Movie.js'));
    ({ default: Theater } = await import('../models/Theater.js'));
    ({ default: Screen } = await import('../models/Screen.js'));
    ({ createBooking } = await import('../controllers/bookingController.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
    checkoutSessionsCreate.mockClear();
});

const createTestMovie = async (overrides = {}) => {
    return Movie.create({
        _id: 'test-movie-1',
        title: 'Test Movie',
        overview: 'A movie for testing.',
        poster_path: '/test.jpg',
        backdrop_path: '/test-backdrop.jpg',
        release_date: '2026-01-01',
        genres: [{ id: 1, name: 'Test' }],
        casts: [{ name: 'Test Actor' }],
        vote_average: 7.5,
        runtime: 100,
        ...overrides,
    });
};

const DEFAULT_ROWS = 'ABCDEFGHIJ'.split('').map((label) => ({ label, seatCount: 9, seatType: 'regular' }));

const createTestScreen = async (rows = DEFAULT_ROWS) => {
    const theater = await Theater.create({
        name: 'Test Theater',
        slug: 'test-theater-test-city',
        city: 'Test City',
        address: '123 Test St',
        timezone: 'Asia/Kolkata',
        geolocation: { lat: 0, lng: 0 },
        contactEmail: 'test-theater@example.com',
    });

    return Screen.create({
        theater: theater._id,
        name: 'Screen 1',
        rows,
    });
};

const createTestShow = async (overrides = {}, rows = DEFAULT_ROWS) => {
    const movie = await createTestMovie();
    const screen = await createTestScreen(rows);
    return Show.create({
        movie: movie._id,
        screen: screen._id,
        showDateTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
        showPrice: 200,
        occupiedSeats: {},
        ...overrides,
    });
};

const bookingReq = ({ userId, showId, selectedSeats }) =>
    createMockReq({
        userId,
        body: { showId, selectedSeats },
        headers: { origin: 'http://localhost:5173' },
    });

describe('createBooking — concurrent seat reservation', () => {
    it('only lets one of two concurrent requests for the same seat succeed', async () => {
        const show = await createTestShow();

        const reqA = bookingReq({ userId: 'user-a', showId: show._id.toString(), selectedSeats: ['A1'] });
        const reqB = bookingReq({ userId: 'user-b', showId: show._id.toString(), selectedSeats: ['A1'] });

        const [resultA, resultB] = await Promise.all([
            invokeController(createBooking, reqA),
            invokeController(createBooking, reqB),
        ]);

        const statusCodes = [resultA.statusCode, resultB.statusCode].sort();
        expect(statusCodes).toEqual([200, 409]);

        const successResult = resultA.statusCode === 200 ? resultA : resultB;
        const conflictResult = resultA.statusCode === 200 ? resultB : resultA;

        expect(successResult.body.success).toBe(true);
        expect(conflictResult.body.success).toBe(false);
        expect(conflictResult.body.code).toBe('SEATS_UNAVAILABLE');

        const bookings = await Booking.find({ show: show._id.toString() });
        expect(bookings).toHaveLength(1);
        expect(bookings[0].bookedSeats).toEqual(['A1']);

        const refreshedShow = await Show.findById(show._id);
        expect(Object.keys(refreshedShow.occupiedSeats)).toEqual(['A1']);
    });

    it('lets two concurrent requests for different seats both succeed', async () => {
        const show = await createTestShow();

        const reqA = bookingReq({ userId: 'user-a', showId: show._id.toString(), selectedSeats: ['A1'] });
        const reqB = bookingReq({ userId: 'user-b', showId: show._id.toString(), selectedSeats: ['A2'] });

        const [resultA, resultB] = await Promise.all([
            invokeController(createBooking, reqA),
            invokeController(createBooking, reqB),
        ]);

        expect(resultA.statusCode).toBe(200);
        expect(resultB.statusCode).toBe(200);

        const bookings = await Booking.find({ show: show._id.toString() });
        expect(bookings).toHaveLength(2);
    });

    it('returns 404 when the show does not exist', async () => {
        const req = bookingReq({ userId: 'user-a', showId: '000000000000000000000000', selectedSeats: ['A1'] });

        const result = await invokeController(createBooking, req);

        expect(result.statusCode).toBe(404);
        expect(result.body.code).toBe('SHOW_NOT_FOUND');
    });
});

describe('createBooking — seat count limit', () => {
    it('rejects more than 5 seats with a 400', async () => {
        const show = await createTestShow();
        const req = bookingReq({
            userId: 'user-a',
            showId: show._id.toString(),
            selectedSeats: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'],
        });

        const result = await invokeController(createBooking, req);

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('TOO_MANY_SEATS');

        const bookings = await Booking.find({ show: show._id.toString() });
        expect(bookings).toHaveLength(0);
    });

    it('accepts exactly 5 seats', async () => {
        const show = await createTestShow();
        const req = bookingReq({
            userId: 'user-a',
            showId: show._id.toString(),
            selectedSeats: ['A1', 'A2', 'A3', 'A4', 'A5'],
        });

        const result = await invokeController(createBooking, req);

        expect(result.statusCode).toBe(200);
    });
});

describe('createBooking — staged seat releases', () => {
    it('rejects a seat whose release wave has not started yet', async () => {
        const show = await createTestShow({
            releaseSchedule: [
                { percentage: 30, releasesAt: new Date(Date.now() - 60_000) },
                { percentage: 70, releasesAt: new Date(Date.now() + 60_000) },
            ],
        });

        const result = await invokeController(
            createBooking,
            bookingReq({ userId: 'user-a', showId: show._id.toString(), selectedSeats: ['D1'] })
        );

        expect(result.statusCode).toBe(409);
        expect(result.body.code).toBe('SEATS_NOT_RELEASED');
        expect(await Booking.countDocuments({ show: show._id.toString() })).toBe(0);
    });

    it('allows released seats while later waves remain locked', async () => {
        const show = await createTestShow({
            releaseSchedule: [
                { percentage: 30, releasesAt: new Date(Date.now() - 60_000) },
                { percentage: 70, releasesAt: new Date(Date.now() + 60_000) },
            ],
        });

        const result = await invokeController(
            createBooking,
            bookingReq({ userId: 'user-a', showId: show._id.toString(), selectedSeats: ['A1'] })
        );

        expect(result.statusCode).toBe(200);
    });
});

describe('createBooking — ticket protection add-on', () => {
    it('records and itemizes the 8% protection fee separately at checkout', async () => {
        const show = await createTestShow();
        const req = createMockReq({
            userId: 'user-a',
            body: { showId: show._id.toString(), selectedSeats: ['A1'], ticketProtection: true },
            headers: { origin: 'http://localhost:5173' },
        });

        const result = await invokeController(createBooking, req);

        expect(result.statusCode).toBe(200);
        const booking = await Booking.findOne({ user: 'user-a', show: show._id.toString() });
        expect(booking.ticketProtection).toMatchObject({ purchased: true, feeAmount: 16, feeCollected: false });
        expect(booking.amount).toBe(216);
        const stripeLineItems = checkoutSessionsCreate.mock.calls[0][0].line_items;
        expect(stripeLineItems).toContainEqual(expect.objectContaining({
            price_data: expect.objectContaining({
                product_data: { name: 'Ticket Protection (non-refundable when used)' },
                unit_amount: 1600,
            }),
            quantity: 1,
        }));
    });

    it('rejects a non-boolean protection choice', async () => {
        const show = await createTestShow();
        const req = createMockReq({
            userId: 'user-a',
            body: { showId: show._id.toString(), selectedSeats: ['A1'], ticketProtection: 'yes' },
            headers: { origin: 'http://localhost:5173' },
        });

        const result = await invokeController(createBooking, req);
        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('INVALID_INPUT');
        expect(checkoutSessionsCreate).not.toHaveBeenCalled();
    });
});

describe('createBooking — seat ID validation', () => {
    it.each([
        ['lowercase letter', ['a1']],
        ['out-of-range row letter', ['Z1']],
        ['seat 0', ['A0']],
        ['no number', ['A']],
        ['extra characters', ['A11']],
        ['non-string seat', [1]],
    ])('rejects invalid seat id: %s', async (_label, selectedSeats) => {
        const show = await createTestShow();
        const req = bookingReq({ userId: 'user-a', showId: show._id.toString(), selectedSeats });

        const result = await invokeController(createBooking, req);

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('INVALID_SEATS');
    });

    it('accepts a valid seat id', async () => {
        const show = await createTestShow();
        const req = bookingReq({ userId: 'user-a', showId: show._id.toString(), selectedSeats: ['J9'] });

        const result = await invokeController(createBooking, req);

        expect(result.statusCode).toBe(200);
    });

    it('rejects missing showId or empty seat list with a 400', async () => {
        const show = await createTestShow();

        const noShowId = bookingReq({ userId: 'user-a', showId: undefined, selectedSeats: ['A1'] });
        const emptySeats = bookingReq({ userId: 'user-a', showId: show._id.toString(), selectedSeats: [] });

        const resultNoShowId = await invokeController(createBooking, noShowId);
        const resultEmptySeats = await invokeController(createBooking, emptySeats);

        expect(resultNoShowId.statusCode).toBe(400);
        expect(resultNoShowId.body.code).toBe('INVALID_INPUT');
        expect(resultEmptySeats.statusCode).toBe(400);
        expect(resultEmptySeats.body.code).toBe('INVALID_INPUT');
    });
});

describe('createBooking — validates against the show\'s actual screen config', () => {
    it('accepts a seat in a short premium row and rejects one past its seat count', async () => {

        const show = await createTestShow({}, [
            { label: 'A', seatCount: 9, seatType: 'regular' },
            { label: 'B', seatCount: 9, seatType: 'regular' },
            { label: 'C', seatCount: 6, seatType: 'premium' },
        ]);

        const validReq = bookingReq({ userId: 'user-a', showId: show._id.toString(), selectedSeats: ['C6'] });
        const validResult = await invokeController(createBooking, validReq);
        expect(validResult.statusCode).toBe(200);

        const invalidReq = bookingReq({ userId: 'user-b', showId: show._id.toString(), selectedSeats: ['C7'] });
        const invalidResult = await invokeController(createBooking, invalidReq);
        expect(invalidResult.statusCode).toBe(400);
        expect(invalidResult.body.code).toBe('INVALID_SEATS');
    });

    it('rejects a row letter that does not exist on this screen even if another screen has it', async () => {
        const show = await createTestShow({}, [
            { label: 'A', seatCount: 9, seatType: 'regular' },
            { label: 'B', seatCount: 9, seatType: 'regular' },
            { label: 'C', seatCount: 6, seatType: 'premium' },
        ]);

        const req = bookingReq({ userId: 'user-a', showId: show._id.toString(), selectedSeats: ['J9'] });
        const result = await invokeController(createBooking, req);

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('INVALID_SEATS');
    });
});
