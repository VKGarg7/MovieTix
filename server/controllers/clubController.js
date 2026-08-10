import mongoose from 'mongoose';
import Club from '../models/Club.js';
import ClubMember from '../models/ClubMember.js';
import Theater from '../models/Theater.js';
import Show from '../models/Show.js';
import Booking from '../models/Booking.js';
import User from '../models/User.js';
import asyncHandler from '../utils/asyncHandler.js';
import AppError from '../utils/AppError.js';
import { SCREEN_WITH_THEATER, getScreenIdsForTheater } from '../utils/theaterScope.js';
import { getGenreNames } from '../utils/movieGenres.js';

export const createClub = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { theaterId, name, genreOrTag } = req.body;

    if (!theaterId || !mongoose.Types.ObjectId.isValid(theaterId)) {
        throw new AppError('A valid theaterId is required', 400, 'INVALID_INPUT');
    }
    if (!name || typeof name !== 'string' || !name.trim()) {
        throw new AppError('name is required', 400, 'INVALID_INPUT');
    }
    if (!genreOrTag || typeof genreOrTag !== 'string' || !genreOrTag.trim()) {
        throw new AppError('genreOrTag is required', 400, 'INVALID_INPUT');
    }

    const theater = await Theater.findById(theaterId);
    if (!theater) {
        throw new AppError('Theater not found', 404, 'THEATER_NOT_FOUND');
    }

    const club = await Club.create({
        theaterId, name: name.trim(), genreOrTag: genreOrTag.trim(), createdBy: userId,
    });

    req.log.info({ clubId: club._id.toString(), theaterId, userId }, 'Club created');
    res.json({ success: true, club });
});

export const listClubsForTheater = asyncHandler(async (req, res) => {
    const { theaterId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(theaterId)) {
        throw new AppError('Invalid theaterId', 400, 'INVALID_INPUT');
    }

    const clubs = await Club.find({ theaterId }).sort({ createdAt: -1 });
    const memberCounts = await Promise.all(clubs.map(club => ClubMember.countDocuments({ club: club._id })));

    const clubsWithCounts = clubs.map((club, i) => ({ ...club.toObject(), memberCount: memberCounts[i] }));

    res.json({ success: true, clubs: clubsWithCounts });
});

const findNextMatchingShow = async (club) => {
    const screenIds = await getScreenIdsForTheater(club.theaterId);

    const shows = await Show.find({
        screen: { $in: screenIds },
        showDateTime: { $gte: new Date() },
        isCancelled: { $ne: true },
    }).populate(SCREEN_WITH_THEATER).populate('movie').sort({ showDateTime: 1 });

    return shows.find(show => getGenreNames(show.movie).includes(club.genreOrTag)) || null;
};

export const getClub = asyncHandler(async (req, res) => {
    const { clubId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(clubId)) {
        throw new AppError('Invalid clubId', 400, 'INVALID_INPUT');
    }

    const club = await Club.findById(clubId);
    if (!club) {
        throw new AppError('Club not found', 404, 'CLUB_NOT_FOUND');
    }

    const { userId } = req.auth?.() || {};
    const viewerMembership = userId ? await ClubMember.findOne({ club: club._id, user: userId }) : null;
    const isMember = Boolean(viewerMembership);
    const visibleToClub = viewerMembership?.visibleToClub || false;
    const viewerCanSeeAttendees = isMember && visibleToClub;

    const nextShow = await findNextMatchingShow(club);

    let attendees = [];
    if (nextShow && viewerCanSeeAttendees) {
        const bookings = await Booking.find({ show: nextShow._id.toString(), isPaid: true });
        const bookedUserIds = [...new Set(bookings.map(b => b.user))];

        const visibleMembers = await ClubMember.find({
            club: club._id, user: { $in: bookedUserIds }, visibleToClub: true,
        });
        const visibleUserIds = visibleMembers.map(m => m.user).filter(id => id !== userId);

        const users = await User.find({ _id: { $in: visibleUserIds } }).select('name image');
        attendees = users.map(u => ({ _id: u._id, name: u.name, image: u.image }));
    }

    res.json({
        success: true,
        club,
        nextShow: nextShow ? {
            showId: nextShow._id.toString(),
            showDateTime: nextShow.showDateTime,
            movieTitle: nextShow.movie?.title,
            theaterName: nextShow.screen?.theater?.name,
            screenName: nextShow.screen?.name,
        } : null,
        isMember,
        visibleToClub,
        viewerCanSeeAttendees,
        attendees,
    });
});

export const joinClub = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { clubId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(clubId)) {
        throw new AppError('Invalid clubId', 400, 'INVALID_INPUT');
    }

    const club = await Club.findById(clubId);
    if (!club) {
        throw new AppError('Club not found', 404, 'CLUB_NOT_FOUND');
    }

    let member;
    try {
        member = await ClubMember.create({ club: clubId, user: userId });
    } catch (error) {
        if (error.code === 11000) {
            throw new AppError('Already a member of this club', 409, 'ALREADY_MEMBER');
        }
        throw error;
    }

    req.log.info({ clubId, userId }, 'User joined club');
    res.json({ success: true, member });
});

export const leaveClub = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { clubId } = req.params;

    const member = await ClubMember.findOneAndDelete({ club: clubId, user: userId });
    if (!member) {
        throw new AppError('You are not a member of this club', 404, 'NOT_A_MEMBER');
    }

    req.log.info({ clubId, userId }, 'User left club');
    res.json({ success: true });
});

export const setVisibility = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { clubId } = req.params;
    const { visibleToClub } = req.body;

    if (typeof visibleToClub !== 'boolean') {
        throw new AppError('visibleToClub must be a boolean', 400, 'INVALID_INPUT');
    }

    const member = await ClubMember.findOneAndUpdate(
        { club: clubId, user: userId },
        { visibleToClub },
        { new: true }
    );
    if (!member) {
        throw new AppError('You are not a member of this club', 404, 'NOT_A_MEMBER');
    }

    req.log.info({ clubId, userId, visibleToClub }, 'Club visibility updated');
    res.json({ success: true, member });
});
