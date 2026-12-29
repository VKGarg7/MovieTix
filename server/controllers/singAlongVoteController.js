import mongoose from 'mongoose';
import Movie from '../models/Movie.js';
import Screen from '../models/Screen.js';
import SingAlongVote from '../models/SingAlongVote.js';
import Theater from '../models/Theater.js';
import asyncHandler from '../utils/asyncHandler.js';
import AppError from '../utils/AppError.js';

const MIN_VOTES_FOR_RESULT = 3;
const MAX_CANDIDATES = 8;
const MUSICAL_GENRE_FILTER = {
    $or: [
        { 'genres.name': { $regex: /^(music|musical)$/i } },
        { genres: { $elemMatch: { $regex: /^(music|musical)$/i } } },
    ],
};

const resolveTheaterId = (req, requestedTheaterId, { required = false } = {}) => {
    const { role, theaterId: adminTheaterId } = req.adminContext || {};
    if (role === 'theaterAdmin') {
        if (requestedTheaterId && requestedTheaterId !== adminTheaterId) {
            throw new AppError('You can only manage sing-along votes for your theater', 403, 'NOT_AUTHORIZED');
        }
        return new mongoose.Types.ObjectId(adminTheaterId);
    }

    if (!requestedTheaterId) {
        if (required) throw new AppError('theaterId is required', 400, 'INVALID_INPUT');
        return null;
    }
    if (!mongoose.Types.ObjectId.isValid(requestedTheaterId)) {
        throw new AppError('theaterId must be a valid ID', 400, 'INVALID_INPUT');
    }
    return new mongoose.Types.ObjectId(requestedTheaterId);
};

const ensureActiveTheater = async (theaterId) => {
    const theater = await Theater.findOne({ _id: theaterId, isActive: true });
    if (!theater) throw new AppError('Theater not found or inactive', 404, 'THEATER_NOT_FOUND');
    return theater;
};

const buildTally = (vote) => {
    const counts = new Map(vote.candidateMovieIds.map(movieId => [movieId, 0]));
    for (const ballot of vote.votes) {
        if (counts.has(ballot.movieId)) counts.set(ballot.movieId, counts.get(ballot.movieId) + 1);
    }
    return counts;
};

const serializeVote = async (vote, userId = null) => {
    const allMovieIds = [...new Set([
        ...vote.candidateMovieIds,
        vote.winningMovieId,
        vote.selectedMovieId,
    ].filter(Boolean))];
    const movies = await Movie.find({ _id: { $in: allMovieIds } }, { title: 1, poster_path: 1 });
    const movieById = new Map(movies.map(movie => [movie._id, movie]));
    const tally = buildTally(vote);
    const candidates = vote.candidateMovieIds.map(movieId => ({
        movieId,
        title: movieById.get(movieId)?.title || 'Unknown',
        poster_path: movieById.get(movieId)?.poster_path || null,
        votes: tally.get(movieId) || 0,
    }));
    const totalVotes = vote.votes.length;
    const hasEnoughVotes = totalVotes >= MIN_VOTES_FOR_RESULT;
    const winner = hasEnoughVotes
        ? candidates.reduce((best, candidate) => candidate.votes > (best?.votes ?? -1) ? candidate : best, null)
        : null;

    return {
        voteId: vote._id,
        theaterId: vote.theaterId,
        candidates,
        totalVotes,
        myVote: userId ? vote.votes.find(ballot => ballot.userId === userId)?.movieId || null : null,
        hasEnoughVotes,
        winner,
        status: vote.status,
        winningMovieId: vote.winningMovieId,
        selectedMovieId: vote.selectedMovieId,
        selectedMovieTitle: movieById.get(vote.selectedMovieId)?.title || null,
        resolutionNote: vote.resolutionNote,
        resolvedAt: vote.resolvedAt,
    };
};

export const getTheaterSingAlongVote = asyncHandler(async (req, res) => {
    const { theaterId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(theaterId)) {
        throw new AppError('A valid theaterId is required', 400, 'INVALID_INPUT');
    }
    const theater = await Theater.findOne({ _id: theaterId, isActive: true }, { _id: 1 });
    if (!theater) throw new AppError('Theater not found', 404, 'THEATER_NOT_FOUND');

    const vote = await SingAlongVote.findOne({ theaterId, status: 'open' });
    const userId = req.auth()?.userId || null;
    res.json({ success: true, vote: vote ? await serializeVote(vote, userId) : null });
});

export const castSingAlongVote = asyncHandler(async (req, res) => {
    const { theaterId } = req.params;
    const userId = req.auth().userId;
    const { movieId } = req.body;

    if (!mongoose.Types.ObjectId.isValid(theaterId) || typeof movieId !== 'string') {
        throw new AppError('A valid theaterId and movieId are required', 400, 'INVALID_INPUT');
    }

    const vote = await SingAlongVote.findOne({ theaterId, status: 'open' });
    if (!vote) throw new AppError('There is no active sing-along vote for this theater', 404, 'VOTE_NOT_FOUND');
    if (!vote.candidateMovieIds.includes(movieId)) {
        throw new AppError('movieId must be one of this vote’s eligible musicals', 400, 'INVALID_CHOICE');
    }

    const updated = await SingAlongVote.findOneAndUpdate(
        { _id: vote._id, status: 'open', 'votes.userId': userId },
        { $set: { 'votes.$.movieId': movieId }, $inc: { __v: 1 } },
        { new: true }
    );
    const finalVote = updated || await SingAlongVote.findOneAndUpdate(
        { _id: vote._id, status: 'open', 'votes.userId': { $ne: userId } },
        { $push: { votes: { userId, movieId } }, $inc: { __v: 1 } },
        { new: true }
    ) || await SingAlongVote.findOne({ _id: vote._id, status: 'open' });
    if (!finalVote || finalVote.status !== 'open') {
        throw new AppError('Voting has closed for this theater', 409, 'VOTING_CLOSED');
    }

    res.json({ success: true, vote: await serializeVote(finalVote, userId) });
});

export const getEligibleSingAlongMusicals = asyncHandler(async (req, res) => {
    const theaterId = resolveTheaterId(req, req.query.theaterId, { required: true });
    await ensureActiveTheater(theaterId);
    const hasScreen = await Screen.exists({ theater: theaterId });
    if (!hasScreen) throw new AppError('Add a screen to this theater before creating a sing-along vote', 409, 'SCREEN_REQUIRED');

    const movies = await Movie.find(MUSICAL_GENRE_FILTER, {
        _id: 1,
        title: 1,
        poster_path: 1,
        release_date: 1,
    }).sort({ title: 1 }).limit(200);
    res.json({ success: true, theaterId, movies });
});

export const getAdminSingAlongVotes = asyncHandler(async (req, res) => {
    const theaterId = resolveTheaterId(req, req.query.theaterId);
    const filter = theaterId ? { theaterId } : {};
    const [votes, scopedTheater] = await Promise.all([
        SingAlongVote.find(filter).sort({ createdAt: -1 }).limit(50),
        req.adminContext.role === 'theaterAdmin'
            ? Promise.resolve(req.adminContext.theaterId)
            : Promise.resolve(theaterId?.toString() || null),
    ]);
    const serializedVotes = await Promise.all(votes.map(vote => serializeVote(vote)));
    res.json({ success: true, theaterId: scopedTheater, votes: serializedVotes });
});

export const createSingAlongVote = asyncHandler(async (req, res) => {
    const theaterId = resolveTheaterId(req, req.body.theaterId, { required: true });
    await ensureActiveTheater(theaterId);
    const candidateMovieIds = req.body.candidateMovieIds;
    if (!Array.isArray(candidateMovieIds)
        || candidateMovieIds.length < 2
        || candidateMovieIds.length > MAX_CANDIDATES
        || candidateMovieIds.some(id => typeof id !== 'string')
        || new Set(candidateMovieIds).size !== candidateMovieIds.length) {
        throw new AppError(`Choose 2-${MAX_CANDIDATES} unique eligible musicals`, 400, 'INVALID_INPUT');
    }

    const musicals = await Movie.find({
        _id: { $in: candidateMovieIds },
        ...MUSICAL_GENRE_FILTER,
    }, { _id: 1 });
    if (musicals.length !== candidateMovieIds.length) {
        throw new AppError('All candidates must be eligible musicals in the MovieTix catalog', 400, 'INVALID_CANDIDATES');
    }

    try {
        const vote = await SingAlongVote.create({ theaterId, candidateMovieIds });
        res.status(201).json({ success: true, vote: await serializeVote(vote) });
    } catch (error) {
        if (error.code === 11000) {
            throw new AppError('This theater already has an active sing-along vote', 409, 'ACTIVE_VOTE_EXISTS');
        }
        throw error;
    }
});

export const resolveSingAlongVote = asyncHandler(async (req, res) => {
    const { voteId } = req.params;
    const { action, selectedMovieId, note } = req.body;
    if (!mongoose.Types.ObjectId.isValid(voteId) || !['approve', 'reject'].includes(action)) {
        throw new AppError('A valid voteId and action (approve or reject) are required', 400, 'INVALID_INPUT');
    }

    const vote = await SingAlongVote.findById(voteId);
    if (!vote) throw new AppError('Sing-along vote not found', 404, 'VOTE_NOT_FOUND');
    const scopedTheaterId = resolveTheaterId(req, vote.theaterId.toString(), { required: true });
    if (!vote.theaterId.equals(scopedTheaterId)) {
        throw new AppError('You can only resolve votes for your theater', 403, 'NOT_AUTHORIZED');
    }
    if (vote.status !== 'open') throw new AppError('This vote has already been resolved', 409, 'VOTE_ALREADY_RESOLVED');

    const tally = buildTally(vote);
    const hasEnoughVotes = vote.votes.length >= MIN_VOTES_FOR_RESULT;
    const winner = hasEnoughVotes
        ? vote.candidateMovieIds.reduce((best, movieId) => tally.get(movieId) > (tally.get(best) ?? -1) ? movieId : best, vote.candidateMovieIds[0])
        : null;

    if (action === 'reject') {
        if (typeof note !== 'string' || note.trim().length < 3) {
            throw new AppError('Add a short reason before rejecting this vote outcome', 400, 'RESOLUTION_NOTE_REQUIRED');
        }
        const resolved = await SingAlongVote.findOneAndUpdate(
            { _id: voteId, status: 'open', __v: vote.__v },
            {
                $set: {
                    status: 'rejected',
                    winningMovieId: winner,
                    selectedMovieId: null,
                    resolutionNote: note.trim(),
                    resolvedBy: req.auth().userId,
                    resolvedAt: new Date(),
                },
                $inc: { __v: 1 },
            },
            { new: true }
        );
        if (!resolved) throw new AppError('This vote has already been resolved', 409, 'VOTE_ALREADY_RESOLVED');
        return res.json({ success: true, vote: await serializeVote(resolved) });
    }

    if (!hasEnoughVotes || !winner) {
        throw new AppError(`At least ${MIN_VOTES_FOR_RESULT} votes are required before approving a winner`, 409, 'INSUFFICIENT_VOTES');
    }
    if (typeof selectedMovieId !== 'string') {
        throw new AppError('Choose a winning or substitute musical before approving', 400, 'INVALID_INPUT');
    }
    const [selectedMovie] = await Movie.find({
        _id: selectedMovieId,
        ...MUSICAL_GENRE_FILTER,
    }, { _id: 1 });
    if (!selectedMovie) {
        throw new AppError('The selected title must be an eligible musical', 400, 'INVALID_SUBSTITUTE');
    }
    if (selectedMovieId !== winner && (typeof note !== 'string' || note.trim().length < 3)) {
        throw new AppError('Add a short reason when substituting the vote winner', 400, 'RESOLUTION_NOTE_REQUIRED');
    }

    const resolved = await SingAlongVote.findOneAndUpdate(
        { _id: voteId, status: 'open', __v: vote.__v },
        {
            $set: {
                status: 'approved',
                winningMovieId: winner,
                selectedMovieId,
                resolutionNote: typeof note === 'string' ? note.trim() : '',
                resolvedBy: req.auth().userId,
                resolvedAt: new Date(),
            },
            $inc: { __v: 1 },
        },
        { new: true }
    );
    if (!resolved) throw new AppError('This vote has already been resolved', 409, 'VOTE_ALREADY_RESOLVED');
    res.json({ success: true, vote: await serializeVote(resolved) });
});
