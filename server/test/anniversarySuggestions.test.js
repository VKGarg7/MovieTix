import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createTestTheater, createTestScreen, createTestMovie, createTestShow } from './helpers/factories.js';

let Show, findQualifyingAnniversary, computeOccupancyConfidence, buildRationale, buildMarketingCopy;

beforeAll(async () => {
    await startTestDb();
    ({ default: Show } = await import('../models/Show.js'));
    ({ findQualifyingAnniversary, computeOccupancyConfidence, buildRationale, buildMarketingCopy } =
        await import('../utils/anniversarySuggestions.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
});

describe('findQualifyingAnniversary', () => {
    const today = new Date('2026-08-08');

    it('qualifies a movie whose 10-year anniversary falls within the next quarter', () => {
        const result = findQualifyingAnniversary('2016-09-01', today);
        expect(result).toEqual({ anniversaryYear: 10, anniversaryDate: new Date('2026-09-01') });
    });

    it('excludes a movie whose anniversary is 6 months out', () => {
        const result = findQualifyingAnniversary('2016-02-08', today);
        expect(result).toBeNull();
    });

    it('excludes a movie at a non-round anniversary year', () => {
        const result = findQualifyingAnniversary('2019-08-15', today);
        expect(result).toBeNull();
    });

    it('includes an anniversary exactly at the 90-day boundary', () => {
        const releaseDate = new Date(today.getTime());
        releaseDate.setDate(releaseDate.getDate() + 90);
        releaseDate.setFullYear(releaseDate.getFullYear() - 5);
        const releaseDateStr = releaseDate.toISOString().split('T')[0];

        const result = findQualifyingAnniversary(releaseDateStr, today);
        expect(result).not.toBeNull();
        expect(result.anniversaryYear).toBe(5);
    });
});

describe('computeOccupancyConfidence', () => {
    const setup = async (showCount, occupiedPerShow) => {
        const theater = await createTestTheater();
        const screen = await createTestScreen(theater._id, { rows: [{ label: 'A', seatCount: 10, seatType: 'regular' }] });
        const movie = await createTestMovie();
        const shows = [];
        for (let i = 0; i < showCount; i++) {
            const occupiedSeats = {};
            for (let s = 1; s <= occupiedPerShow; s++) occupiedSeats[`A${s}`] = 'user-x';
            shows.push(await createTestShow(movie._id, screen._id, {
                showDateTime: new Date(Date.now() - (i + 1) * 24 * 60 * 60 * 1000),
                occupiedSeats,
            }));
        }
        return { theater, screen, movie, shows };
    };

    it('returns high confidence for 3+ shows averaging above threshold', async () => {
        const { movie, screen } = await setup(4, 8); 
        const result = await computeOccupancyConfidence({ movieId: movie._id, theaterScreenIds: [screen._id] });
        expect(result.confidence).toBe('high');
        expect(result.sampleSize).toBe(4);
    });

    it('returns medium confidence for 1-2 shows above threshold', async () => {
        const { movie, screen } = await setup(2, 8);
        const result = await computeOccupancyConfidence({ movieId: movie._id, theaterScreenIds: [screen._id] });
        expect(result.confidence).toBe('medium');
        expect(result.sampleSize).toBe(2);
    });

    it('returns low confidence with zero shows at the theater', async () => {
        const theater = await createTestTheater();
        const screen = await createTestScreen(theater._id);
        const movie = await createTestMovie();
        const result = await computeOccupancyConfidence({ movieId: movie._id, theaterScreenIds: [screen._id] });
        expect(result.confidence).toBe('low');
        expect(result.sampleSize).toBe(0);
    });

    it('returns low confidence when average occupancy is below threshold, even with many samples', async () => {
        const { movie, screen } = await setup(5, 2); // 20% occupancy
        const result = await computeOccupancyConfidence({ movieId: movie._id, theaterScreenIds: [screen._id] });
        expect(result.confidence).toBe('low');
        expect(result.sampleSize).toBe(5);
    });
});

describe('buildRationale / buildMarketingCopy', () => {
    it('builds an occupancy-based rationale when samples exist', () => {
        const rationale = buildRationale({ sampleSize: 4, avgOccupancyPct: 78, voteAverage: 8.2 });
        expect(rationale).toBe('Averaged 78% occupancy across 4 past screenings at this theater');
    });

    it('builds a rating-fallback rationale with zero samples', () => {
        const rationale = buildRationale({ sampleSize: 0, avgOccupancyPct: null, voteAverage: 8.2 });
        expect(rationale).toBe('No screening history at this theater — TMDB rating 8.2/10');
    });

    it('builds marketing copy referencing the title and anniversary year', () => {
        const copy = buildMarketingCopy({ title: 'Example Movie', anniversaryYear: 10, tagline: 'Never forget.' });
        expect(copy).toContain('10 years of Example Movie');
        expect(copy).toContain('Never forget.');
    });
});
