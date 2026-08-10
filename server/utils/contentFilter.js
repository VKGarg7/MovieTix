import { getGenreNames } from './movieGenres.js';

export const isMovieAllowedForSubProfile = (movie, subProfile) => {
    const { mode, genres } = subProfile?.contentFilter || {};
    if (!genres || genres.length === 0) return true;

    const movieGenres = getGenreNames(movie);
    const intersects = movieGenres.some(g => genres.includes(g));

    return mode === 'allow' ? intersects : !intersects;
};

export const buildGenreMongoFilter = (contentFilter) => {
    const { mode, genres } = contentFilter || {};
    if (!genres || genres.length === 0) return null;

    return mode === 'allow'
        ? { genres: { $elemMatch: { name: { $in: genres } } } }
        : { genres: { $not: { $elemMatch: { name: { $in: genres } } } } };
};
