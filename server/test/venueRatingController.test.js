import mongoose from 'mongoose';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';
import { createTestTheater, createTestScreen, createTestMovie, createTestShow } from './helpers/factories.js';

let Booking, VenueRating, getAdminVenueQuality, submitVenueRating, getUserBookings;

beforeAll(async () => {
    await startTestDb();
    ({ default: Booking } = await import('../models/Booking.js'));
    ({ default: VenueRating } = await import('../models/VenueRating.js'));
    ({ getAdminVenueQuality, submitVenueRating } = await import('../controllers/venueRatingController.js'));
    ({ getUserBookings } = await import('../controllers/userController.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
});

describe('submitVenueRating', () => {
    it('accepts and edits a venue rating only for the owner of a completed, paid booking', async () => {
        const theater = await createTestTheater();
        const screen = await createTestScreen(theater._id);
        const movie = await createTestMovie();
        const show = await createTestShow(movie._id, screen._id, { showDateTime: new Date(Date.now() - 60_000) });
        const booking = await Booking.create({
            user: 'user-1',
            show: show._id.toString(),
            amount: 200,
            bookedSeats: ['A1'],
            isPaid: true,
            status: 'confirmed',
        });
        const dimensions = { sound: 4, seatComfort: 3, cleanliness: 5, temperature: 4 };
        const req = createMockReq({ userId: 'user-1', body: { bookingId: booking._id.toString(), dimensions } });

        const first = await invokeController(submitVenueRating, req);
        expect(first.statusCode).toBe(200);
        expect(first.body.rating.theaterId.toString()).toBe(theater._id.toString());
        expect(first.body.rating.screenId.toString()).toBe(screen._id.toString());

        const updated = await invokeController(submitVenueRating, {
            ...req,
            body: { bookingId: booking._id.toString(), dimensions: { ...dimensions, cleanliness: 2 } },
        });
        expect(updated.statusCode).toBe(200);
        expect(updated.body.rating.dimensions.cleanliness).toBe(2);
        expect(await VenueRating.countDocuments({ bookingId: booking._id })).toBe(1);

        const wrongOwner = await invokeController(submitVenueRating, {
            ...req,
            auth: () => ({ userId: 'another-user' }),
        });
        expect(wrongOwner.statusCode).toBe(403);

        const upcomingShow = await createTestShow(movie._id, screen._id, {
            showDateTime: new Date(Date.now() + 60_000),
        });
        const upcomingBooking = await Booking.create({
            user: 'user-1',
            show: upcomingShow._id.toString(),
            amount: 200,
            bookedSeats: ['A2'],
            isPaid: true,
            status: 'confirmed',
        });
        const prematureRating = await invokeController(submitVenueRating, {
            ...req,
            body: { bookingId: upcomingBooking._id.toString(), dimensions },
        });
        expect(prematureRating.statusCode).toBe(403);

        const bookings = await invokeController(getUserBookings, createMockReq({
            userId: 'user-1',
            query: { category: 'Completed' },
        }));
        expect(bookings.body.bookings[0].venueRating.dimensions.cleanliness).toBe(2);
    });

    it('rejects ratings with dimensions outside the fixed integer scale', async () => {
        const result = await invokeController(submitVenueRating, createMockReq({
            userId: 'user-1',
            body: {
                bookingId: new mongoose.Types.ObjectId().toString(),
                dimensions: { sound: 5.5, seatComfort: 4, cleanliness: 4, temperature: 3 },
            },
        }));

        expect(result.statusCode).toBe(400);
    });

    it('rejects dimensions outside the fixed venue questionnaire', async () => {
        const result = await invokeController(submitVenueRating, createMockReq({
            userId: 'user-1',
            body: {
                bookingId: new mongoose.Types.ObjectId().toString(),
                dimensions: { sound: 5, seatComfort: 4, cleanliness: 4, temperature: 3, movieStory: 5 },
            },
        }));

        expect(result.statusCode).toBe(400);
    });
});

describe('getAdminVenueQuality', () => {
    it('shows scores only after five responses and flags a meaningful per-dimension weekly decline', async () => {
        const theater = await createTestTheater();
        const screen = await createTestScreen(theater._id);
        const freshScreen = await createTestScreen(theater._id, { name: 'Screen 2' });
        const otherTheater = await createTestTheater({
            name: 'INOX',
            slug: 'inox-mumbai',
            city: 'Mumbai',
            contactEmail: 'inox@example.com',
        });
        await createTestScreen(otherTheater._id);

        const now = new Date();
        const ratings = [];
        for (let index = 0; index < 3; index++) {
            ratings.push({
                userId: `older-${index}`,
                theaterId: theater._id,
                screenId: screen._id,
                bookingId: new mongoose.Types.ObjectId(),
                dimensions: { sound: 4, seatComfort: 4, cleanliness: 5, temperature: 4 },
                createdAt: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
                updatedAt: now,
            });
            ratings.push({
                userId: `recent-${index}`,
                theaterId: theater._id,
                screenId: screen._id,
                bookingId: new mongoose.Types.ObjectId(),
                dimensions: { sound: 4, seatComfort: 4, cleanliness: 2, temperature: 4 },
                createdAt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
                updatedAt: now,
            });
        }
        await VenueRating.create(ratings);

        const result = await invokeController(getAdminVenueQuality, createMockReq({
            userId: 'theater-admin',
            adminContext: { role: 'theaterAdmin', theaterId: theater._id.toString() },
        }));

        expect(result.statusCode).toBe(200);
        expect(result.body.venueQuality).toHaveLength(2);
        const ratedScreen = result.body.venueQuality.find(item => item.screenId === screen._id.toString());
        const unreportedScreen = result.body.venueQuality.find(item => item.screenId === freshScreen._id.toString());
        expect(ratedScreen.ratingCount).toBe(6);
        expect(ratedScreen.dimensions.cleanliness.average).toBe(3.5);
        expect(ratedScreen.dimensions.cleanliness.declining).toBe(true);
        expect(ratedScreen.dimensions.sound.declining).toBe(false);
        expect(unreportedScreen.enoughData).toBe(false);
        expect(unreportedScreen.dimensions.sound.average).toBeNull();
    });

    it('keeps a theater admin scoped to their theater even if another theater is requested', async () => {
        const theaterA = await createTestTheater();
        const theaterB = await createTestTheater({
            name: 'INOX',
            slug: 'inox-mumbai',
            city: 'Mumbai',
            contactEmail: 'inox@example.com',
        });
        await createTestScreen(theaterA._id);
        await createTestScreen(theaterB._id);

        const result = await invokeController(getAdminVenueQuality, createMockReq({
            userId: 'theater-admin',
            query: { theaterId: theaterB._id.toString() },
            adminContext: { role: 'theaterAdmin', theaterId: theaterA._id.toString() },
        }));

        expect(result.statusCode).toBe(200);
        expect(result.body.venueQuality).toHaveLength(1);
        expect(result.body.venueQuality[0].theaterId.toString()).toBe(theaterA._id.toString());
    });
});
