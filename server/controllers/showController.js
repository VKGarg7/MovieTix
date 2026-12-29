import mongoose from 'mongoose';
import { DateTime } from 'luxon';
import Movie from '../models/Movie.js';
import Show from '../models/Show.js';
import Screen from '../models/Screen.js';
import Booking from '../models/Booking.js';
import User from '../models/User.js';
import sendEmail from '../configs/nodeMailer.js';
import { inngest } from '../inngest/index.js';
import asyncHandler from '../utils/asyncHandler.js';
import AppError from '../utils/AppError.js';
import { assertScreenBelongsToTheater, hasPaidBookings, SCREEN_WITH_THEATER } from '../utils/theaterScope.js';
import { releaseSeatsAndNotifyWaitlist, getSeatCapacityInfo } from '../utils/seatOperations.js';
import { renderEmail, highlight } from '../utils/emailTemplate.js';
import tmdb from '../utils/tmdbClient.js';
import { getBookableMovieIds, getOrderedBookableMovieIds } from '../utils/showQueries.js';
import { getGenreNames } from '../utils/movieGenres.js';
import { ACCOMMODATION_VALUES } from '../utils/accommodations.js';
import { fetchApplicableRules, computeShowPrice } from '../utils/dynamicPricing.js';
import { getShowtimeSuggestions } from '../utils/showtimeSuggestions.js';
import { recordAudit } from '../utils/auditLog.js';
import { maskMovieForMystery, isMysteryRevealed } from '../utils/mysteryMovie.js';
import Review from '../models/Review.js';
import { computeDivergenceBadge } from '../utils/divergenceBadge.js';
import { qualifiesForFlashSeats, FLASH_SEATS_WINDOW_HOURS } from '../utils/flashSeats.js';
import { loadVerifiedSubProfile } from '../middleware/actingProfile.js';
import { isMovieAllowedForSubProfile } from '../utils/contentFilter.js';
import { getSeatReleaseStatus, validateReleaseSchedule } from '../utils/seatReleases.js';
import SingAlongVote from '../models/SingAlongVote.js';


export const getNowPlayingMovies = asyncHandler(async (req, res) => {
    const { data } = await tmdb.get('/movie/now_playing');
    const movies = data.results;
    res.json({ success: true, movies: movies })
});


export const searchMovies = asyncHandler(async (req, res) => {
    const { query } = req.query;

    if (!query || typeof query !== 'string' || query.trim().length < 2) {
        return res.json({ success: true, movies: [] });
    }

    const trimmedQuery = query.trim();

    const localMovies = await Movie.find(
        { $text: { $search: trimmedQuery } },
        { score: { $meta: 'textScore' } }
    ).sort({ score: { $meta: 'textScore' } }).limit(20);

    if (localMovies.length > 0) {
        return res.json({ success: true, movies: localMovies, source: 'local' });
    }

    const { data } = await tmdb.get('/search/movie', { params: { query: trimmedQuery } });

    res.json({ success: true, movies: data.results, source: 'tmdb' });
});


export const searchBookableMovies = asyncHandler(async (req, res) => {
    const { query } = req.query;

    if (!query || typeof query !== 'string' || query.trim().length < 2) {
        return res.json({ success: true, movies: [], source: 'local' });
    }

    const trimmedQuery = query.trim();

    const bookableMovieIds = await getBookableMovieIds();

    const localMovies = await Movie.find(
        { _id: { $in: bookableMovieIds }, $text: { $search: trimmedQuery } },
        { score: { $meta: 'textScore' } }
    ).sort({ score: { $meta: 'textScore' } }).limit(20);

    if (localMovies.length > 0) {
        return res.json({ success: true, movies: localMovies, source: 'local' });
    }

    const { data } = await tmdb.get('/search/movie', { params: { query: trimmedQuery } });

    res.json({ success: true, movies: data.results, source: 'tmdb' });
});


const SIMILAR_MOVIES_LIMIT = 8;
const MIN_SIMILAR_MOVIES = 2;

export const getSimilarMovies = asyncHandler(async (req, res) => {
    const { movieId } = req.params;

    const movie = await Movie.findById(movieId);
    if (!movie) {
        throw new AppError('Movie not found', 404, 'MOVIE_NOT_FOUND');
    }

    const genreNames = getGenreNames(movie);
    if (genreNames.length === 0) {
        return res.json({ success: true, movies: [] });
    }

    const similarMovies = await Movie.find({
        _id: { $ne: movieId },
        genres: { $elemMatch: { name: { $in: genreNames } } },
    }).limit(SIMILAR_MOVIES_LIMIT);

    if (similarMovies.length < MIN_SIMILAR_MOVIES) {
        return res.json({ success: true, movies: [] });
    }

    res.json({ success: true, movies: similarMovies });
});


const MYSTERY_REVEAL_VALUES = ['onBooking', 'atTheater'];

const validateAccommodations = (accommodations) => {
    if (accommodations === undefined) return [];
    if (!Array.isArray(accommodations) || !accommodations.every(a => ACCOMMODATION_VALUES.includes(a))) {
        throw new AppError(`accommodations must be an array of: ${ACCOMMODATION_VALUES.join(', ')}`, 400, 'INVALID_INPUT');
    }
    return accommodations;
};

const validateLiveEventFields = ({ isLiveEvent, liveEventId, simulcastStartTime, combinedRuntimeMinutes }) => {
    if (!isLiveEvent) return { liveEventId: null, simulcastStartTime: null, combinedRuntimeMinutes: null };

    if (liveEventId !== undefined && !mongoose.Types.ObjectId.isValid(liveEventId)) {
        throw new AppError('liveEventId must be a valid id', 400, 'INVALID_INPUT');
    }
    const resolvedLiveEventId = liveEventId || new mongoose.Types.ObjectId().toString();

    const parsedSimulcastStart = new Date(simulcastStartTime);
    if (!simulcastStartTime || Number.isNaN(parsedSimulcastStart.getTime())) {
        throw new AppError('simulcastStartTime is required for a live event and must be a valid date', 400, 'INVALID_INPUT');
    }
    if (combinedRuntimeMinutes !== undefined && (!Number.isFinite(combinedRuntimeMinutes) || combinedRuntimeMinutes <= 0)) {
        throw new AppError('combinedRuntimeMinutes must be a positive number', 400, 'INVALID_INPUT');
    }

    return {
        liveEventId: resolvedLiveEventId,
        simulcastStartTime: parsedSimulcastStart,
        combinedRuntimeMinutes: combinedRuntimeMinutes || null,
    };
};

export const addShow = asyncHandler(async (req, res) => {
    const {
        movieId, screenId, showsInput, showPrice, isMysteryMovie, mysteryRevealAt, isRelaxedScreening, accommodations,
        isLiveEvent, liveEventId, simulcastStartTime, combinedRuntimeMinutes,
        releaseSchedule, isSingAlong, singAlongVoteId,
    } = req.body;

    if (!movieId || !screenId || !Array.isArray(showsInput) || showsInput.length === 0) {
        throw new AppError('movieId, screenId and showsInput are required', 400, 'INVALID_INPUT');
    }
    if (typeof showPrice !== 'number' || !Number.isFinite(showPrice) || showPrice <= 0) {
        throw new AppError('showPrice must be a positive number', 400, 'INVALID_INPUT');
    }
    if (mysteryRevealAt !== undefined && !MYSTERY_REVEAL_VALUES.includes(mysteryRevealAt)) {
        throw new AppError(`mysteryRevealAt must be one of: ${MYSTERY_REVEAL_VALUES.join(', ')}`, 400, 'INVALID_INPUT');
    }
    const validAccommodations = validateAccommodations(accommodations);
    const liveEventFields = validateLiveEventFields({ isLiveEvent, liveEventId, simulcastStartTime, combinedRuntimeMinutes });
    const validatedReleaseSchedule = validateReleaseSchedule(releaseSchedule);

    const screen = await Screen.findById(screenId).populate('theater');
    if (!screen) {
        throw new AppError('Screen not found', 404, 'SCREEN_NOT_FOUND');
    }

    assertScreenBelongsToTheater(screen, req.adminContext);

    if (isSingAlong !== undefined && typeof isSingAlong !== 'boolean') {
        throw new AppError('isSingAlong must be a boolean', 400, 'INVALID_INPUT');
    }
    if (isSingAlong && !mongoose.Types.ObjectId.isValid(singAlongVoteId)) {
        throw new AppError('A sing-along show must reference an approved vote', 400, 'INVALID_SING_ALONG_VOTE');
    }
    if (!isSingAlong && singAlongVoteId) {
        throw new AppError('singAlongVoteId can only be used for a sing-along show', 400, 'INVALID_SING_ALONG_VOTE');
    }

    const theaterTimezone = screen.theater.timezone;

    let movie = await Movie.findById(movieId);

    if (!movie) {
        const [movieDetailsResponse, movieCreditsResponse] = await Promise.all([
            tmdb.get(`/movie/${movieId}`),
            tmdb.get(`/movie/${movieId}/credits`),
        ]);

        const movieApiData = movieDetailsResponse.data;
        const movieCreditsData = movieCreditsResponse.data;

        const movieDetails = {
            _id: movieId,
            title: movieApiData.title,
            overview: movieApiData.overview,
            poster_path: movieApiData.poster_path,
            backdrop_path: movieApiData.backdrop_path,
            genres: movieApiData.genres,
            casts: movieCreditsData.cast,
            release_date: movieApiData.release_date,
            original_language: movieApiData.original_language,
            tagline: movieApiData.tagline || "",
            vote_average: movieApiData.vote_average,
            runtime: movieApiData.runtime,
        };

        movie = await Movie.create(movieDetails);
    }

    if (isSingAlong) {
        const approvedVote = await SingAlongVote.findOne({
            _id: singAlongVoteId,
            theaterId: screen.theater._id,
            status: 'approved',
            selectedMovieId: movieId,
        });
        if (!approvedVote) {
            throw new AppError('This movie and theater do not match an approved sing-along vote', 409, 'SING_ALONG_NOT_APPROVED');
        }
    }

    const isFirstShowForMovie = !(await Show.exists({ movie: movieId }));

    const showsToCreate = [];

    showsInput.forEach(show => {
        const showDate = show.date;

        let timeArray;

        if (Array.isArray(show.time)) {
            timeArray = show.time;
        } else if (typeof show.time === 'string') {
            timeArray = show.time.split(',').map(t => t.trim());
        } else {
            req.log.warn({ time: show.time }, 'Invalid show time format');
            return;
        }

        timeArray.forEach((time) => {
            const showDateTime = DateTime.fromISO(`${showDate}T${time}`, { zone: theaterTimezone }).toJSDate();

            if (Number.isNaN(showDateTime.getTime())) {
                req.log.warn({ showDate, time, theaterTimezone }, 'Invalid show date/time, skipping');
                return;
            }
            if (validatedReleaseSchedule.some(wave => wave.releasesAt >= showDateTime)) {
                throw new AppError('Every release wave must occur before the showtime', 400, 'INVALID_RELEASE_SCHEDULE');
            }

            showsToCreate.push({
                movie: movieId,
                screen: screenId,
                showDateTime,
                showPrice,
                releaseSchedule: validatedReleaseSchedule,
                occupiedSeats: {},
                isMysteryMovie: Boolean(isMysteryMovie),
                mysteryRevealAt: mysteryRevealAt || 'onBooking',
                isRelaxedScreening: Boolean(isRelaxedScreening),
                accommodations: validAccommodations,
                isLiveEvent: Boolean(isLiveEvent),
                isSingAlong: Boolean(isSingAlong),
                singAlongVoteId: isSingAlong ? singAlongVoteId : null,
                ...liveEventFields,
            });
        });
    });

    let insertedShows = [];
    if (showsToCreate.length > 0) {
        insertedShows = await Show.insertMany(showsToCreate);
    }

    if (isSingAlong && insertedShows.length > 0) {
        const scheduledVote = await SingAlongVote.updateOne(
            { _id: singAlongVoteId, status: 'approved' },
            { $set: { status: 'scheduled' } }
        );
        if (scheduledVote.modifiedCount !== 1) {
            req.log.warn({ singAlongVoteId, showIds: insertedShows.map(show => show._id) }, 'Sing-along vote was not marked scheduled');
        }
    }

    if (isFirstShowForMovie && showsToCreate.length > 0) {
        await inngest.send({
            name: 'app/show.added',
            data: { movieId: movie._id, movieTitle: movie.title }
        })
    }

    if (insertedShows.length > 0) {
        await recordAudit({
            req,
            action: 'create',
            entityType: 'Show',
            entityId: insertedShows[0]._id,
            diff: {
                after: {
                    movieId,
                    screenId,
                    showPrice,
                    releaseSchedule: validatedReleaseSchedule,
                    showsCreated: insertedShows.length,
                    showIds: insertedShows.map(s => s._id.toString()),
                    showDateTimes: insertedShows.map(s => s.showDateTime),
                },
            },
        });
    }

    req.log.info({ movieId, showsCreated: showsToCreate.length }, 'Show added');
    res.json({
        success: true,
        message: 'Show Added successfully.',
        liveEventId: liveEventFields.liveEventId || undefined,
    });
});


export const suggestShowtimes = asyncHandler(async (req, res) => {
    const { movieId, screenId } = req.query;

    if (!movieId || !screenId) {
        throw new AppError('movieId and screenId are required', 400, 'INVALID_INPUT');
    }
    if (!mongoose.Types.ObjectId.isValid(screenId)) {
        throw new AppError('Invalid screenId', 400, 'INVALID_INPUT');
    }

    const screen = await Screen.findById(screenId).populate('theater');
    if (!screen) {
        throw new AppError('Screen not found', 404, 'SCREEN_NOT_FOUND');
    }

    assertScreenBelongsToTheater(screen, req.adminContext);

    let movie = await Movie.findById(movieId);
    if (!movie) {
        try {
            const { data: movieApiData } = await tmdb.get(`/movie/${movieId}`);
            movie = { genres: movieApiData.genres };
        } catch (error) {
            req.log.warn({ err: error, movieId }, 'Could not fetch movie genres from TMDB for suggestions; falling back to theater-wide history');
            movie = null;
        }
    }

    const genreNames = movie ? getGenreNames(movie) : [];

    const suggestions = await getShowtimeSuggestions({
        theaterId: screen.theater._id,
        genreNames,
        timezone: screen.theater.timezone,
    });

    res.json({ success: true, suggestions });
});


const getReviewStatsByMovie = async (movieIds) => {
    if (movieIds.length === 0) return new Map();
    const stats = await Review.aggregate([
        { $match: { movie: { $in: movieIds } } },
        { $group: { _id: '$movie', averageRating: { $avg: '$rating' }, reviewCount: { $sum: 1 } } },
    ]);
    return new Map(stats.map(s => [s._id, s]));
};

const withDivergenceBadge = (movie, reviewStatsByMovie) => {
    const stats = reviewStatsByMovie.get(movie._id);
    const divergenceBadge = computeDivergenceBadge(movie.vote_average, stats?.averageRating ?? null, stats?.reviewCount ?? 0);
    return divergenceBadge ? { ...movie.toObject(), divergenceBadge } : movie;
};
const resolveActingSubProfileForBrowse = async (req) => {
    const subProfileId = req.headers['x-acting-profile'];
    if (!subProfileId) return null;

    const { userId } = req.auth?.() || {};
    if (!userId) return null;

    return loadVerifiedSubProfile(userId, subProfileId);
};

export const getShows = asyncHandler(async (req, res) => {
    const { theaterId } = req.query;

    if (theaterId && !mongoose.Types.ObjectId.isValid(theaterId)) {
        throw new AppError('Invalid theaterId', 400, 'INVALID_INPUT');
    }

    const subProfile = await resolveActingSubProfileForBrowse(req);

    const movieOrder = await getOrderedBookableMovieIds(theaterId);

    const movies = await Movie.find({ _id: { $in: movieOrder.map(m => m._id) } });
    const movieById = new Map(movies.map(movie => [movie._id.toString(), movie]));
    const reviewStatsByMovie = await getReviewStatsByMovie(movies.map(m => m._id));

    const orderedMovies = movieOrder
        .map(({ _id, allMysteryUnrevealed, hasRelaxedScreening }) => {
            const movie = movieById.get(_id.toString());
            if (!movie) return null;
            if (subProfile && !isMovieAllowedForSubProfile(movie, subProfile)) return null;
            const withBadges = allMysteryUnrevealed ? maskMovieForMystery(movie) : withDivergenceBadge(movie, reviewStatsByMovie);
            const plainMovie = withBadges.toObject ? withBadges.toObject() : withBadges;
            return { ...plainMovie, hasRelaxedScreening: Boolean(hasRelaxedScreening) };
        })
        .filter(Boolean);

    res.json({ success: true, shows: orderedMovies });
});


export const getShow = asyncHandler(async (req, res) => {
    const { movieId } = req.params;
    const { theaterId } = req.query;

    if (theaterId && !mongoose.Types.ObjectId.isValid(theaterId)) {
        throw new AppError('Invalid theaterId', 400, 'INVALID_INPUT');
    }

    const subProfile = await resolveActingSubProfileForBrowse(req);
    if (subProfile) {
        const requestedMovie = await Movie.findById(movieId);
        if (requestedMovie && !isMovieAllowedForSubProfile(requestedMovie, subProfile)) {
            throw new AppError('This movie is not available for this profile', 403, 'CONTENT_FILTERED');
        }
    }

    const match = { movie: movieId, showDateTime: { $gte: new Date() }, isCancelled: { $ne: true } };

    const pipeline = [
        { $match: match },
        { $lookup: { from: 'screens', localField: 'screen', foreignField: '_id', as: 'screen' } },
        { $unwind: '$screen' },
        { $lookup: { from: 'theaters', localField: 'screen.theater', foreignField: '_id', as: 'screen.theater' } },
        { $unwind: '$screen.theater' },
    ];

    if (theaterId) {
        pipeline.push({ $match: { 'screen.theater._id': new mongoose.Types.ObjectId(theaterId) } });
    }

    const [shows, movie] = await Promise.all([
        Show.aggregate(pipeline),
        Movie.findById(movieId),
    ]);

    const rulesByTheater = new Map();
    const getRulesFor = async (tId) => {
        const key = tId.toString();
        if (!rulesByTheater.has(key)) {
            rulesByTheater.set(key, await fetchApplicableRules(tId));
        }
        return rulesByTheater.get(key);
    };

    const dateTime = {};
    let allShownMysteryUnrevealed = shows.length > 0;

    for (const show of shows) {
        const rules = await getRulesFor(show.screen.theater._id);
        const computedPrice = computeShowPrice(show.showPrice, rules, {
            showDateTime: show.showDateTime,
            timezone: show.screen.theater.timezone,
            showId: show._id.toString(),
        });

        const date = show.showDateTime.toISOString().split("T")[0];
        if (!dateTime[date]) {
            dateTime[date] = []
        }

        const { occupiedCount, totalCapacity, isSoldOut } = getSeatCapacityInfo(show);
        const releaseStatus = getSeatReleaseStatus(show);
        if (!show.isMysteryMovie) allShownMysteryUnrevealed = false;

        dateTime[date].push({
            time: show.showDateTime,
            showId: show._id,
            screen: show.screen,
            showPrice: show.showPrice,
            computedPrice,
            occupiedCount,
            totalCapacity,
            availableSeatCount: Math.max(0, releaseStatus.releasedSeatCount - occupiedCount),
            isSoldOut,
            releasedSeatCount: releaseStatus.releasedSeatCount,
            lockedSeatCount: releaseStatus.lockedSeatCount,
            nextReleaseAt: releaseStatus.nextReleaseAt,
            releaseSchedule: show.releaseSchedule || [],
            isMysteryMovie: show.isMysteryMovie,
            mysteryRevealAt: show.mysteryRevealAt,
            isRelaxedScreening: show.isRelaxedScreening,
            accommodations: show.accommodations || [],
            isLiveEvent: show.isLiveEvent,
            isSingAlong: show.isSingAlong,
            simulcastStartTime: show.simulcastStartTime,
            combinedRuntimeMinutes: show.combinedRuntimeMinutes,
        })
    }

    let responseMovie = movie;
    if (allShownMysteryUnrevealed) {
        responseMovie = maskMovieForMystery(movie);
    } else if (movie) {
        const reviewStatsByMovie = await getReviewStatsByMovie([movie._id]);
        responseMovie = withDivergenceBadge(movie, reviewStatsByMovie);
    }

    res.json({ success: true, movie: responseMovie, dateTime })
});


export const getFlashSeats = asyncHandler(async (req, res) => {
    const { theaterId } = req.query;

    if (theaterId && !mongoose.Types.ObjectId.isValid(theaterId)) {
        throw new AppError('Invalid theaterId', 400, 'INVALID_INPUT');
    }

    const now = new Date();
    const windowEnd = new Date(now.getTime() + FLASH_SEATS_WINDOW_HOURS * 60 * 60 * 1000);

    const filter = {
        showDateTime: { $gt: now, $lte: windowEnd },
        isCancelled: { $ne: true },
    };
    if (theaterId) filter['screen'] = { $in: await Screen.distinct('_id', { theater: theaterId }) };

    const shows = await Show.find(filter).populate(SCREEN_WITH_THEATER).populate('movie');

    const qualifyingShows = shows.filter(show => qualifiesForFlashSeats(show, now));
    if (qualifyingShows.length === 0) {
        return res.json({ success: true, shows: [] });
    }

    const rulesByTheater = new Map();
    const getRulesFor = async (tId) => {
        const key = tId.toString();
        if (!rulesByTheater.has(key)) {
            rulesByTheater.set(key, await fetchApplicableRules(tId));
        }
        return rulesByTheater.get(key);
    };

    const results = [];
    for (const show of qualifyingShows) {
        const rules = await getRulesFor(show.screen.theater._id);
        const computedPrice = computeShowPrice(show.showPrice, rules, {
            showDateTime: show.showDateTime,
            timezone: show.screen.theater.timezone,
            showId: show._id.toString(),
        });
        if (computedPrice >= show.showPrice) continue; 

        const { occupiedCount, totalCapacity } = getSeatCapacityInfo(show);
        const revealed = isMysteryRevealed(show, { isPaid: false });

        results.push({
            showId: show._id,
            showDateTime: show.showDateTime,
            theater: { _id: show.screen.theater._id, name: show.screen.theater.name, city: show.screen.theater.city },
            screen: { name: show.screen.name },
            movie: revealed ? show.movie : maskMovieForMystery(show.movie),
            isMysteryMovie: show.isMysteryMovie,
            showPrice: show.showPrice,
            computedPrice,
            occupiedCount,
            totalCapacity,
        });
    }

    results.sort((a, b) => new Date(a.showDateTime) - new Date(b.showDateTime));

    res.json({ success: true, shows: results });
});


const OCCUPANCY_PULSE_WINDOW_HOURS = 24;

const buildOccupancyPulse = async (theaterId) => {
    const now = new Date();
    const windowEnd = new Date(now.getTime() + OCCUPANCY_PULSE_WINDOW_HOURS * 60 * 60 * 1000);

    const pipeline = [
        {
            $match: {
                showDateTime: { $gte: now, $lte: windowEnd },
                isCancelled: { $ne: true },
            },
        },
        { $lookup: { from: 'screens', localField: 'screen', foreignField: '_id', as: 'screenDoc' } },
        { $unwind: '$screenDoc' },
        ...(theaterId ? [{ $match: { 'screenDoc.theater': new mongoose.Types.ObjectId(theaterId) } }] : []),
        { $lookup: { from: 'theaters', localField: 'screenDoc.theater', foreignField: '_id', as: 'theaterDoc' } },
        { $unwind: { path: '$theaterDoc', preserveNullAndEmptyArrays: true } },
        { $lookup: { from: 'movies', localField: 'movie', foreignField: '_id', as: 'movieDoc' } },
        { $unwind: '$movieDoc' },
        {
            $project: {
                _id: 1,
                showDateTime: 1,
                showPrice: 1,
                title: '$movieDoc.title',
                poster_path: '$movieDoc.poster_path',
                genres: '$movieDoc.genres',
                original_language: '$movieDoc.original_language',
                runtime: '$movieDoc.runtime',
                vote_average: '$movieDoc.vote_average',
                isSingAlong: 1,
                screenName: '$screenDoc.name',
                theaterId: '$screenDoc.theater',
                theaterName: '$theaterDoc.name',
                totalCapacity: '$screenDoc.totalCapacity',
                occupiedCount: { $size: { $objectToArray: '$occupiedSeats' } },
            },
        },
        {
            $project: {
                _id: 1,
                showDateTime: 1,
                title: 1,
                poster_path: 1,
                genres: 1,
                original_language: 1,
                runtime: 1,
                vote_average: 1,
                isSingAlong: 1,
                screenName: 1,
                theaterId: 1,
                theaterName: 1,
                totalCapacity: 1,
                occupiedCount: 1,
                revenue: { $multiply: ['$occupiedCount', '$showPrice'] },
                occupancyPct: {
                    $cond: [
                        { $gt: ['$totalCapacity', 0] },
                        { $round: [{ $multiply: [{ $divide: ['$occupiedCount', '$totalCapacity'] }, 100] }, 1] },
                        null,
                    ],
                },
            },
        },
        { $sort: { showDateTime: 1 } },
    ];

    return Show.aggregate(pipeline);
};

export const getOccupancyPulse = asyncHandler(async (req, res) => {
    const { theaterId } = req.query;
    if (theaterId && !mongoose.Types.ObjectId.isValid(theaterId)) {
        throw new AppError('Invalid theaterId', 400, 'INVALID_INPUT');
    }
    if (!theaterId) {
        throw new AppError('theaterId is required', 400, 'INVALID_INPUT');
    }

    const shows = await buildOccupancyPulse(theaterId);
    res.json({ success: true, windowHours: OCCUPANCY_PULSE_WINDOW_HOURS, shows });
});

export const getAdminOccupancyPulse = asyncHandler(async (req, res) => {
    const { role, theaterId } = req.adminContext;
    const { theaterId: queryTheaterId } = req.query;

    let scopedTheaterId = null;
    if (role === 'theaterAdmin') {
        scopedTheaterId = theaterId;
    } else if (queryTheaterId) {
        if (!mongoose.Types.ObjectId.isValid(queryTheaterId)) {
            throw new AppError('Invalid theaterId', 400, 'INVALID_INPUT');
        }
        scopedTheaterId = queryTheaterId;
    }

    const shows = await buildOccupancyPulse(scopedTheaterId);
    res.json({ success: true, windowHours: OCCUPANCY_PULSE_WINDOW_HOURS, shows });
});

const loadShowForAdmin = async (showId, adminContext) => {
    if (!mongoose.Types.ObjectId.isValid(showId)) {
        throw new AppError('Invalid showId', 400, 'INVALID_INPUT');
    }

    const show = await Show.findById(showId).populate('screen');
    if (!show) {
        throw new AppError('Show not found', 404, 'SHOW_NOT_FOUND');
    }

    assertScreenBelongsToTheater(show.screen, adminContext);
    return show;
};

const invalidatePendingBookings = async (show, movieTitle) => {
    const pendingBookings = await Booking.find({ show: show._id.toString(), isPaid: false });
    if (pendingBookings.length === 0) return;

    const seatsToRelease = pendingBookings.flatMap(b => b.bookedSeats);
    await releaseSeatsAndNotifyWaitlist(show._id, seatsToRelease);

    await Booking.deleteMany({ _id: { $in: pendingBookings.map(b => b._id) } });

    const userIds = [...new Set(pendingBookings.map(b => b.user))];
    const users = await User.find({ _id: { $in: userIds } }).select('name email');

    await Promise.allSettled(users.map(user => sendEmail({
        to: user.email,
        subject: `Your pending booking for "${movieTitle}" was cancelled`,
        body: renderEmail({
            greetingName: user.name,
            bodyHtml: `
                <p>The showtime for ${highlight(`"${movieTitle}"`)} you had reserved seats for has changed.</p>
                <p>Your pending (unpaid) seat reservation has been released. Please book again if you're still interested.</p>
            `,
            closingLine: 'Sorry for the inconvenience!',
        }),
    })));
};

export const editShow = asyncHandler(async (req, res) => {
    const { showId } = req.params;
    const {
        showDateTime, showPrice, isMysteryMovie, mysteryRevealAt, isRelaxedScreening, accommodations,
        simulcastStartTime, combinedRuntimeMinutes,
    } = req.body;

    if (showDateTime === undefined && showPrice === undefined && isMysteryMovie === undefined && mysteryRevealAt === undefined
        && isRelaxedScreening === undefined && accommodations === undefined
        && simulcastStartTime === undefined && combinedRuntimeMinutes === undefined) {
        throw new AppError('At least one field to update is required', 400, 'INVALID_INPUT');
    }
    if (showPrice !== undefined && (typeof showPrice !== 'number' || !Number.isFinite(showPrice) || showPrice <= 0)) {
        throw new AppError('showPrice must be a positive number', 400, 'INVALID_INPUT');
    }
    if (mysteryRevealAt !== undefined && !MYSTERY_REVEAL_VALUES.includes(mysteryRevealAt)) {
        throw new AppError(`mysteryRevealAt must be one of: ${MYSTERY_REVEAL_VALUES.join(', ')}`, 400, 'INVALID_INPUT');
    }
    if (accommodations !== undefined) validateAccommodations(accommodations);
    let parsedDateTime;
    if (showDateTime !== undefined) {
        parsedDateTime = new Date(showDateTime);
        if (Number.isNaN(parsedDateTime.getTime())) {
            throw new AppError('showDateTime is not a valid date', 400, 'INVALID_INPUT');
        }
    }
    let parsedSimulcastStart;
    if (simulcastStartTime !== undefined) {
        parsedSimulcastStart = new Date(simulcastStartTime);
        if (Number.isNaN(parsedSimulcastStart.getTime())) {
            throw new AppError('simulcastStartTime is not a valid date', 400, 'INVALID_INPUT');
        }
    }
    if (combinedRuntimeMinutes !== undefined && (!Number.isFinite(combinedRuntimeMinutes) || combinedRuntimeMinutes <= 0)) {
        throw new AppError('combinedRuntimeMinutes must be a positive number', 400, 'INVALID_INPUT');
    }

    const show = await loadShowForAdmin(showId, req.adminContext);

    const timeIsChanging = parsedDateTime && parsedDateTime.getTime() !== show.showDateTime.getTime();
    if (timeIsChanging && await hasPaidBookings(show._id)) {
        throw new AppError('Cannot change the showtime of a show with paid bookings; cancel those bookings first', 409, 'SHOW_HAS_PAID_BOOKINGS');
    }
    const mysteryIsChanging = (isMysteryMovie !== undefined && isMysteryMovie !== show.isMysteryMovie)
        || (mysteryRevealAt !== undefined && mysteryRevealAt !== show.mysteryRevealAt);
    if (mysteryIsChanging && await hasPaidBookings(show._id)) {
        throw new AppError('Cannot change mystery-movie settings on a show with paid bookings', 409, 'SHOW_HAS_PAID_BOOKINGS');
    }
    const liveEventIsChanging = (parsedSimulcastStart && parsedSimulcastStart.getTime() !== show.simulcastStartTime?.getTime())
        || (combinedRuntimeMinutes !== undefined && combinedRuntimeMinutes !== show.combinedRuntimeMinutes);
    if (liveEventIsChanging && await hasPaidBookings(show._id)) {
        throw new AppError('Cannot change live-event details on a show with paid bookings', 409, 'SHOW_HAS_PAID_BOOKINGS');
    }

    const before = {
        showDateTime: show.showDateTime,
        showPrice: show.showPrice,
        isMysteryMovie: show.isMysteryMovie,
        mysteryRevealAt: show.mysteryRevealAt,
        isRelaxedScreening: show.isRelaxedScreening,
        accommodations: show.accommodations,
        simulcastStartTime: show.simulcastStartTime,
        combinedRuntimeMinutes: show.combinedRuntimeMinutes,
    };

    if (showPrice !== undefined) show.showPrice = showPrice;
    if (parsedDateTime) show.showDateTime = parsedDateTime;
    if (isMysteryMovie !== undefined) show.isMysteryMovie = isMysteryMovie;
    if (mysteryRevealAt !== undefined) show.mysteryRevealAt = mysteryRevealAt;
    if (isRelaxedScreening !== undefined) show.isRelaxedScreening = isRelaxedScreening;
    if (accommodations !== undefined) show.accommodations = accommodations;
    if (parsedSimulcastStart) show.simulcastStartTime = parsedSimulcastStart;
    if (combinedRuntimeMinutes !== undefined) show.combinedRuntimeMinutes = combinedRuntimeMinutes;
    await show.save();

    if (timeIsChanging) {
        const movie = await Movie.findById(show.movie);
        await invalidatePendingBookings(show, movie?.title ?? 'your movie');
    }

    await recordAudit({
        req,
        action: 'update',
        entityType: 'Show',
        entityId: show._id,
        diff: {
            before,
            after: {
                showDateTime: show.showDateTime,
                showPrice: show.showPrice,
                isMysteryMovie: show.isMysteryMovie,
                mysteryRevealAt: show.mysteryRevealAt,
                isRelaxedScreening: show.isRelaxedScreening,
                accommodations: show.accommodations,
                simulcastStartTime: show.simulcastStartTime,
                combinedRuntimeMinutes: show.combinedRuntimeMinutes,
            },
        },
    });

    req.log.info({ showId }, 'Show updated');
    res.json({ success: true, message: 'Show updated successfully', show });
});


export const deleteShow = asyncHandler(async (req, res) => {
    const { showId } = req.params;

    const show = await loadShowForAdmin(showId, req.adminContext);

    if (await hasPaidBookings(show._id)) {
        throw new AppError('Cannot delete a show with paid bookings; cancel those bookings first', 409, 'SHOW_HAS_PAID_BOOKINGS');
    }

    const movie = await Movie.findById(show.movie);
    await invalidatePendingBookings(show, movie?.title ?? 'your movie');

    show.isCancelled = true;
    await show.save();

    await recordAudit({
        req,
        action: 'delete',
        entityType: 'Show',
        entityId: show._id,
        diff: { before: { isCancelled: false }, after: { isCancelled: true } },
    });

    req.log.info({ showId }, 'Show cancelled');
    res.json({ success: true, message: 'Show cancelled successfully' });
});


export const getMovieById = asyncHandler(async (req, res) => {
    const { movieId } = req.params;

    const movie = await Movie.findById(movieId);
    if (!movie) {
        throw new AppError('Movie not found', 404, 'MOVIE_NOT_FOUND');
    }

    res.json({ success: true, movie });
});


export const editMovie = asyncHandler(async (req, res) => {
    const { movieId } = req.params;
    const { hasPostCreditsScene } = req.body;

    if (hasPostCreditsScene === undefined) {
        throw new AppError('hasPostCreditsScene is required', 400, 'INVALID_INPUT');
    }
    if (typeof hasPostCreditsScene !== 'boolean') {
        throw new AppError('hasPostCreditsScene must be a boolean', 400, 'INVALID_INPUT');
    }

    const movie = await Movie.findById(movieId);
    if (!movie) {
        throw new AppError('Movie not found', 404, 'MOVIE_NOT_FOUND');
    }

    const before = { hasPostCreditsScene: movie.hasPostCreditsScene };
    movie.hasPostCreditsScene = hasPostCreditsScene;
    await movie.save();

    await recordAudit({
        req,
        action: 'update',
        entityType: 'Movie',
        entityId: movie._id,
        diff: { before, after: { hasPostCreditsScene: movie.hasPostCreditsScene } },
    });

    req.log.info({ movieId, hasPostCreditsScene }, 'Movie updated');
    res.json({ success: true, message: 'Movie updated successfully', movie });
});
