import { describe, expect, it } from 'vitest';
import { getSeatReleaseStatus, validateReleaseSchedule } from '../utils/seatReleases.js';

describe('seat release schedules', () => {
    it('rounds cumulative releases down and unlocks seats in screen order', () => {
        const show = {
            screen: {
                totalCapacity: 90,
                rows: [{ label: 'A', seatCount: 45 }, { label: 'B', seatCount: 45 }],
            },
            releaseSchedule: [
                { percentage: 33, releasesAt: new Date('2026-01-01T10:00:00.000Z') },
                { percentage: 67, releasesAt: new Date('2026-01-01T11:00:00.000Z') },
            ],
        };

        const status = getSeatReleaseStatus(show, new Date('2026-01-01T10:30:00.000Z'));

        expect(status.releasedSeatCount).toBe(29);
        expect(status.lockedSeatCount).toBe(61);
        expect(status.lockedSeats[0]).toBe('A30');
        expect(status.nextReleaseAt).toEqual(show.releaseSchedule[1].releasesAt);
    });

    it('rejects non-increasing times and percentages that do not total 100', () => {
        expect(() => validateReleaseSchedule([
            { percentage: 30, releasesAt: '2026-01-01T10:00:00.000Z' },
            { percentage: 60, releasesAt: '2026-01-01T11:00:00.000Z' },
        ])).toThrowError(/total 100%/);
        expect(() => validateReleaseSchedule([
            { percentage: 50, releasesAt: '2026-01-01T11:00:00.000Z' },
            { percentage: 50, releasesAt: '2026-01-01T10:00:00.000Z' },
        ])).toThrowError(/strictly increasing/);
    });
});
