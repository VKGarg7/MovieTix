import { getSeatCapacityInfo } from './seatOperations.js';
import Show from '../models/Show.js';

export const ROUND_ANNIVERSARY_YEARS = [5, 10, 20, 25];

const MIN_SAMPLE_SIZE_FOR_HIGH_CONFIDENCE = 3;
const OCCUPANCY_THRESHOLD_PCT = 60;

const addYears = (date, years) => {
    const result = new Date(date.getTime());
    result.setFullYear(result.getFullYear() + years);
    return result;
};

export const findQualifyingAnniversary = (releaseDateStr, today, quarterDays = 90) => {
    const releaseDate = new Date(releaseDateStr);
    if (Number.isNaN(releaseDate.getTime())) return null;

    const windowEnd = new Date(today.getTime() + quarterDays * 24 * 60 * 60 * 1000);

    for (const anniversaryYear of ROUND_ANNIVERSARY_YEARS) {
        const anniversaryDate = addYears(releaseDate, anniversaryYear);
        if (anniversaryDate >= today && anniversaryDate <= windowEnd) {
            return { anniversaryYear, anniversaryDate };
        }
    }
    return null;
};

export const computeOccupancyConfidence = async ({ movieId, theaterScreenIds }) => {
    const shows = await Show.find({
        movie: movieId,
        screen: { $in: theaterScreenIds },
        isCancelled: { $ne: true },
    }).populate('screen');

    if (shows.length === 0) {
        return { confidence: 'low', avgOccupancyPct: null, sampleSize: 0 };
    }

    const occupancyPcts = shows.map(show => {
        const { occupiedCount, totalCapacity } = getSeatCapacityInfo(show);
        return totalCapacity > 0 ? (occupiedCount / totalCapacity) * 100 : 0;
    });
    const avgOccupancyPct = Math.round(
        (occupancyPcts.reduce((sum, pct) => sum + pct, 0) / occupancyPcts.length) * 10
    ) / 10;
    const sampleSize = shows.length;

    let confidence;
    if (avgOccupancyPct < OCCUPANCY_THRESHOLD_PCT) {
        confidence = 'low';
    } else if (sampleSize >= MIN_SAMPLE_SIZE_FOR_HIGH_CONFIDENCE) {
        confidence = 'high';
    } else {
        confidence = 'medium';
    }

    return { confidence, avgOccupancyPct, sampleSize };
};

export const buildRationale = ({ sampleSize, avgOccupancyPct, voteAverage }) => {
    if (sampleSize > 0) {
        return `Averaged ${avgOccupancyPct}% occupancy across ${sampleSize} past screening${sampleSize === 1 ? '' : 's'} at this theater`;
    }
    return `No screening history at this theater — TMDB rating ${voteAverage}/10`;
};

export const buildMarketingCopy = ({ title, anniversaryYear, tagline }) =>
    `Celebrate ${anniversaryYear} years of ${title}! ${tagline ? tagline + ' ' : ''}Back on the big screen — don't miss this anniversary screening.`;
