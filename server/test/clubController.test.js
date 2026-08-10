import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';
import { createTestTheater, createTestScreen, createTestMovie, createTestShow } from './helpers/factories.js';

let Club, ClubMember, Booking, User, createClub, listClubsForTheater, getClub, joinClub, leaveClub, setVisibility;

beforeAll(async () => {
    await startTestDb();
    ({ default: Club } = await import('../models/Club.js'));
    ({ default: ClubMember } = await import('../models/ClubMember.js'));
    ({ default: Booking } = await import('../models/Booking.js'));
    ({ default: User } = await import('../models/User.js'));
    ({ createClub, listClubsForTheater, getClub, joinClub, leaveClub, setVisibility } = await import('../controllers/clubController.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
});

const req = (overrides) => createMockReq({ userId: 'user-a', ...overrides });

describe('createClub', () => {
    it('creates a club scoped to a theater', async () => {
        const theater = await createTestTheater();

        const result = await invokeController(createClub, req({
            body: { theaterId: theater._id.toString(), name: 'Weekly Horror Night', genreOrTag: 'Horror' },
        }));

        expect(result.statusCode).toBe(200);
        expect(result.body.club.name).toBe('Weekly Horror Night');
        expect(result.body.club.createdBy).toBe('user-a');
    });

    it('rejects an invalid theaterId', async () => {
        const result = await invokeController(createClub, req({
            body: { theaterId: 'not-an-id', name: 'Club', genreOrTag: 'Horror' },
        }));
        expect(result.statusCode).toBe(400);
    });

    it('rejects a missing name', async () => {
        const theater = await createTestTheater();
        const result = await invokeController(createClub, req({
            body: { theaterId: theater._id.toString(), genreOrTag: 'Horror' },
        }));
        expect(result.statusCode).toBe(400);
    });
});

describe('joinClub / leaveClub', () => {
    it('creates a membership on join', async () => {
        const theater = await createTestTheater();
        const club = await Club.create({ theaterId: theater._id, name: 'Club', genreOrTag: 'Horror', createdBy: 'user-b' });

        const result = await invokeController(joinClub, req({ params: { clubId: club._id.toString() } }));

        expect(result.statusCode).toBe(200);
        const member = await ClubMember.findOne({ club: club._id, user: 'user-a' });
        expect(member).toBeTruthy();
    });

    it('rejects a duplicate join with 409', async () => {
        const theater = await createTestTheater();
        const club = await Club.create({ theaterId: theater._id, name: 'Club', genreOrTag: 'Horror', createdBy: 'user-b' });
        await ClubMember.create({ club: club._id, user: 'user-a' });

        const result = await invokeController(joinClub, req({ params: { clubId: club._id.toString() } }));

        expect(result.statusCode).toBe(409);
        expect(result.body.code).toBe('ALREADY_MEMBER');
    });

    it('removes membership on leave', async () => {
        const theater = await createTestTheater();
        const club = await Club.create({ theaterId: theater._id, name: 'Club', genreOrTag: 'Horror', createdBy: 'user-b' });
        await ClubMember.create({ club: club._id, user: 'user-a' });

        const result = await invokeController(leaveClub, req({ params: { clubId: club._id.toString() } }));

        expect(result.statusCode).toBe(200);
        expect(await ClubMember.findOne({ club: club._id, user: 'user-a' })).toBeNull();
    });

    it('404s leaving a club you are not a member of', async () => {
        const theater = await createTestTheater();
        const club = await Club.create({ theaterId: theater._id, name: 'Club', genreOrTag: 'Horror', createdBy: 'user-b' });

        const result = await invokeController(leaveClub, req({ params: { clubId: club._id.toString() } }));

        expect(result.statusCode).toBe(404);
        expect(result.body.code).toBe('NOT_A_MEMBER');
    });
});

describe('setVisibility', () => {
    it('toggles visibleToClub for a member', async () => {
        const theater = await createTestTheater();
        const club = await Club.create({ theaterId: theater._id, name: 'Club', genreOrTag: 'Horror', createdBy: 'user-b' });
        await ClubMember.create({ club: club._id, user: 'user-a' });

        const result = await invokeController(setVisibility, req({
            params: { clubId: club._id.toString() }, body: { visibleToClub: true },
        }));

        expect(result.statusCode).toBe(200);
        expect(result.body.member.visibleToClub).toBe(true);
    });

    it('rejects a non-boolean body', async () => {
        const theater = await createTestTheater();
        const club = await Club.create({ theaterId: theater._id, name: 'Club', genreOrTag: 'Horror', createdBy: 'user-b' });
        await ClubMember.create({ club: club._id, user: 'user-a' });

        const result = await invokeController(setVisibility, req({
            params: { clubId: club._id.toString() }, body: { visibleToClub: 'yes' },
        }));

        expect(result.statusCode).toBe(400);
    });

    it('404s if not a member', async () => {
        const theater = await createTestTheater();
        const club = await Club.create({ theaterId: theater._id, name: 'Club', genreOrTag: 'Horror', createdBy: 'user-b' });

        const result = await invokeController(setVisibility, req({
            params: { clubId: club._id.toString() }, body: { visibleToClub: true },
        }));

        expect(result.statusCode).toBe(404);
        expect(result.body.code).toBe('NOT_A_MEMBER');
    });
});

describe('listClubsForTheater', () => {
    it('lists clubs at a theater with member counts', async () => {
        const theater = await createTestTheater();
        const club = await Club.create({ theaterId: theater._id, name: 'Club', genreOrTag: 'Horror', createdBy: 'user-b' });
        await ClubMember.create({ club: club._id, user: 'user-a' });
        await ClubMember.create({ club: club._id, user: 'user-b' });

        const result = await invokeController(listClubsForTheater, createMockReq({ params: { theaterId: theater._id.toString() } }));

        expect(result.statusCode).toBe(200);
        expect(result.body.clubs).toHaveLength(1);
        expect(result.body.clubs[0].memberCount).toBe(2);
    });
});

describe('getClub — next matching show', () => {
    it('picks the earliest upcoming show at the theater matching the genre tag', async () => {
        const theater = await createTestTheater();
        const screen = await createTestScreen(theater._id);
        const horrorMovie = await createTestMovie('horror-movie', { genres: [{ id: 1, name: 'Horror' }] });
        const comedyMovie = await createTestMovie('comedy-movie', { genres: [{ id: 2, name: 'Comedy' }] });

        const soonerNonMatch = await createTestShow(comedyMovie._id, screen._id, {
            showDateTime: new Date(Date.now() + 1 * 24 * 60 * 60 * 1000),
        });
        const laterMatch = await createTestShow(horrorMovie._id, screen._id, {
            showDateTime: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
        });
        void soonerNonMatch;

        const club = await Club.create({ theaterId: theater._id, name: 'Horror Club', genreOrTag: 'Horror', createdBy: 'user-a' });

        const result = await invokeController(getClub, createMockReq({ params: { clubId: club._id.toString() } }));

        expect(result.statusCode).toBe(200);
        expect(result.body.nextShow.showId).toBe(laterMatch._id.toString());
    });

    it('ignores shows at other theaters', async () => {
        const theaterA = await createTestTheater();
        const theaterB = await createTestTheater({ name: 'Other', slug: 'other-cinema', contactEmail: 'other@example.com' });
        const screenB = await createTestScreen(theaterB._id);
        const movie = await createTestMovie('m1', { genres: [{ id: 1, name: 'Horror' }] });
        await createTestShow(movie._id, screenB._id, { showDateTime: new Date(Date.now() + 24 * 60 * 60 * 1000) });

        const club = await Club.create({ theaterId: theaterA._id, name: 'Club', genreOrTag: 'Horror', createdBy: 'user-a' });

        const result = await invokeController(getClub, createMockReq({ params: { clubId: club._id.toString() } }));

        expect(result.body.nextShow).toBeNull();
    });

    it('returns nextShow: null (not an error) when nothing matches', async () => {
        const theater = await createTestTheater();
        const club = await Club.create({ theaterId: theater._id, name: 'Club', genreOrTag: 'Horror', createdBy: 'user-a' });

        const result = await invokeController(getClub, createMockReq({ params: { clubId: club._id.toString() } }));

        expect(result.statusCode).toBe(200);
        expect(result.body.nextShow).toBeNull();
    });
});

describe('getClub — attendee visibility', () => {
    const setupClubWithShow = async () => {
        const theater = await createTestTheater();
        const screen = await createTestScreen(theater._id);
        const movie = await createTestMovie('horror-movie', { genres: [{ id: 1, name: 'Horror' }] });
        const show = await createTestShow(movie._id, screen._id, { showDateTime: new Date(Date.now() + 24 * 60 * 60 * 1000) });
        const club = await Club.create({ theaterId: theater._id, name: 'Club', genreOrTag: 'Horror', createdBy: 'user-a' });
        return { theater, screen, movie, show, club };
    };

    it('does not show attendees to a requester who has not opted in', async () => {
        const { show, club } = await setupClubWithShow();
        await User.create({ _id: 'user-b', name: 'Bob', email: 'b@example.com', image: 'x' });
        await ClubMember.create({ club: club._id, user: 'user-a', visibleToClub: false });
        await ClubMember.create({ club: club._id, user: 'user-b', visibleToClub: true });
        await Booking.create({ user: 'user-b', show: show._id.toString(), amount: 200, bookedSeats: ['A1'], isPaid: true, status: 'confirmed' });

        const result = await invokeController(getClub, req({ params: { clubId: club._id.toString() } }));

        expect(result.body.viewerCanSeeAttendees).toBe(false);
        expect(result.body.attendees).toEqual([]);
    });

    it('shows only opted-in, paid-booked fellow members to an opted-in requester', async () => {
        const { show, club } = await setupClubWithShow();
        await User.create({ _id: 'user-b', name: 'Bob', email: 'b@example.com', image: 'x' });
        await User.create({ _id: 'user-c', name: 'Carol', email: 'c@example.com', image: 'x' });
        await ClubMember.create({ club: club._id, user: 'user-a', visibleToClub: true });
        await ClubMember.create({ club: club._id, user: 'user-b', visibleToClub: true });
        await ClubMember.create({ club: club._id, user: 'user-c', visibleToClub: false });
        await Booking.create({ user: 'user-b', show: show._id.toString(), amount: 200, bookedSeats: ['A1'], isPaid: true, status: 'confirmed' });
        await Booking.create({ user: 'user-c', show: show._id.toString(), amount: 200, bookedSeats: ['A2'], isPaid: true, status: 'confirmed' });

        const result = await invokeController(getClub, req({ params: { clubId: club._id.toString() } }));

        expect(result.body.viewerCanSeeAttendees).toBe(true);
        expect(result.body.attendees.map(a => a._id)).toEqual(['user-b']);
    });

    it('excludes unpaid bookings from the attendee list', async () => {
        const { show, club } = await setupClubWithShow();
        await User.create({ _id: 'user-b', name: 'Bob', email: 'b@example.com', image: 'x' });
        await ClubMember.create({ club: club._id, user: 'user-a', visibleToClub: true });
        await ClubMember.create({ club: club._id, user: 'user-b', visibleToClub: true });
        await Booking.create({ user: 'user-b', show: show._id.toString(), amount: 200, bookedSeats: ['A1'], isPaid: false, status: 'pending' });

        const result = await invokeController(getClub, req({ params: { clubId: club._id.toString() } }));

        expect(result.body.attendees).toEqual([]);
    });

    it('an unauthenticated request still returns club + nextShow data with viewerCanSeeAttendees: false', async () => {
        const { club } = await setupClubWithShow();

        const result = await invokeController(getClub, createMockReq({ params: { clubId: club._id.toString() } }));

        expect(result.statusCode).toBe(200);
        expect(result.body.nextShow).toBeTruthy();
        expect(result.body.viewerCanSeeAttendees).toBe(false);
    });
});
