import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';
import { createTestMovie, createTestScreen, createTestShow, createTestTheater } from './helpers/factories.js';
import {
    STANDING_CREW_MIN_SHARED_BOOKINGS,
    STANDING_CREW_WINDOW_DAYS,
    validateStandingCrewInvitees,
} from '../utils/standingCrew.js';

let Booking, GroupBooking, StandingCrewExclusion, User;
let excludeUsualCrewMember, getUsualCrew;
let fixtureSequence = 0;

beforeAll(async () => {
    await startTestDb();
    ({ default: Booking } = await import('../models/Booking.js'));
    ({ default: GroupBooking } = await import('../models/GroupBooking.js'));
    ({ default: StandingCrewExclusion } = await import('../models/StandingCrewExclusion.js'));
    ({ default: User } = await import('../models/User.js'));
    ({ excludeUsualCrewMember, getUsualCrew } = await import('../controllers/standingCrewController.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
});

const createUser = (userId, name = userId) => User.create({
    _id: userId,
    name,
    email: `${userId}@example.com`,
    image: `https://example.com/${userId}.png`,
});

const setupShow = async (showDateTime) => {
    fixtureSequence += 1;
    const theater = await createTestTheater({
        name: `PVR Crew ${fixtureSequence}`,
        slug: `pvr-crew-${fixtureSequence}`,
    });
    const screen = await createTestScreen(theater._id);
    const movie = await createTestMovie(`crew-movie-${fixtureSequence}`);
    return createTestShow(movie._id, screen._id, { showDateTime });
};

const createCompletedGroup = async (participants, showDateTime, { status = 'active', bookingStatus = 'confirmed' } = {}) => {
    const show = await setupShow(showDateTime);
    const group = await GroupBooking.create({
        organizerId: 'organizer',
        show: show._id.toString(),
        seatBlock: participants.map((_, index) => `A${index + 1}`),
        claims: participants.map((userId, index) => ({
            seat: `A${index + 1}`,
            userId,
            isPaid: true,
        })),
        expiresAt: new Date(showDateTime.getTime() + 60 * 60 * 1000),
        status,
    });

    await Booking.create(participants.map((userId, index) => ({
        user: userId,
        show: show._id.toString(),
        groupBookingId: group._id,
        amount: 200,
        bookedSeats: [`A${index + 1}`],
        isPaid: true,
        status: bookingStatus,
    })));
    return group;
};

describe('standing crew recognition', () => {
    it('recognizes only companions with three completed co-attendances in the rolling window', async () => {
        await createUser('viewer');
        await createUser('friend', 'Aditi');
        await createUser('occasional');
        const now = new Date();
        const recent = days => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

        for (let index = 0; index < STANDING_CREW_MIN_SHARED_BOOKINGS; index++) {
            await createCompletedGroup(['viewer', 'friend'], recent(index + 1));
        }
        await createCompletedGroup(['viewer', 'occasional'], recent(4));
        await createCompletedGroup(['viewer', 'occasional'], recent(5));
        await createCompletedGroup(['viewer', 'occasional'], recent(STANDING_CREW_WINDOW_DAYS + 5));
        await createCompletedGroup(['viewer', 'occasional'], recent(6), { status: 'cancelled' });
        await createCompletedGroup(['viewer', 'occasional'], recent(7), { bookingStatus: 'cancelled' });
        await createCompletedGroup(['viewer', 'occasional'], new Date(now.getTime() + 86_400_000));

        const result = await invokeController(getUsualCrew, createMockReq({ userId: 'viewer' }));

        expect(result.statusCode).toBe(200);
        expect(result.body.crew).toEqual([{
            userId: 'friend',
            name: 'Aditi',
            image: 'https://example.com/friend.png',
            sharedBookingCount: 3,
        }]);
    });

    it('permanently excludes a recognized companion from suggestions and invites', async () => {
        await createUser('viewer');
        await createUser('friend');
        const now = Date.now();
        for (let index = 0; index < STANDING_CREW_MIN_SHARED_BOOKINGS; index++) {
            await createCompletedGroup(
                ['viewer', 'friend'],
                new Date(now - (index + 1) * 24 * 60 * 60 * 1000)
            );
        }

        const excluded = await invokeController(excludeUsualCrewMember, createMockReq({
            userId: 'viewer',
            body: { companionUserId: 'friend' },
        }));
        expect(excluded.statusCode).toBe(200);
        expect(await StandingCrewExclusion.countDocuments({ userId: 'viewer', excludedUserId: 'friend' })).toBe(1);

        const suggestions = await invokeController(getUsualCrew, createMockReq({ userId: 'viewer' }));
        expect(suggestions.body.crew).toEqual([]);
        await expect(validateStandingCrewInvitees('viewer', ['friend'])).rejects.toMatchObject({
            statusCode: 403,
            code: 'INVALID_CREW_INVITEE',
        });
    });

    it('rejects self-invites, duplicate recipients, and companions below the threshold', async () => {
        await createUser('viewer');
        await createUser('friend');
        await createCompletedGroup(['viewer', 'friend'], new Date(Date.now() - 86_400_000));

        await expect(validateStandingCrewInvitees('viewer', ['viewer'])).rejects.toMatchObject({
            statusCode: 400,
            code: 'INVALID_INVITEES',
        });
        await expect(validateStandingCrewInvitees('viewer', ['friend', 'friend'])).rejects.toMatchObject({
            statusCode: 400,
            code: 'INVALID_INVITEES',
        });
        await expect(validateStandingCrewInvitees('viewer', ['friend'])).rejects.toMatchObject({
            statusCode: 403,
            code: 'INVALID_CREW_INVITEE',
        });
    });
});
