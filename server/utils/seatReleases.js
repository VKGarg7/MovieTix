import AppError from './AppError.js';

export const validateReleaseSchedule = (releaseSchedule) => {
    if (releaseSchedule === undefined || (Array.isArray(releaseSchedule) && releaseSchedule.length === 0)) return [];
    if (!Array.isArray(releaseSchedule) || releaseSchedule.length < 2) {
        throw new AppError('releaseSchedule must contain at least two waves', 400, 'INVALID_RELEASE_SCHEDULE');
    }

    let totalPercentage = 0;
    let previousReleaseTime = 0;
    const validatedSchedule = releaseSchedule.map((wave) => {
        if (!Number.isInteger(wave?.percentage) || wave.percentage < 1 || wave.percentage > 100) {
            throw new AppError('Each release wave percentage must be a whole number between 1 and 100', 400, 'INVALID_RELEASE_SCHEDULE');
        }
        const releasesAt = new Date(wave.releasesAt);
        if (!wave.releasesAt || Number.isNaN(releasesAt.getTime()) || releasesAt.getTime() <= previousReleaseTime) {
            throw new AppError('Release wave times must be valid and strictly increasing', 400, 'INVALID_RELEASE_SCHEDULE');
        }

        totalPercentage += wave.percentage;
        if (totalPercentage > 100) {
            throw new AppError('Release wave percentages cannot exceed 100%', 400, 'INVALID_RELEASE_SCHEDULE');
        }
        previousReleaseTime = releasesAt.getTime();
        return { percentage: wave.percentage, releasesAt };
    });

    if (totalPercentage !== 100) {
        throw new AppError('Release wave percentages must total 100%', 400, 'INVALID_RELEASE_SCHEDULE');
    }

    return validatedSchedule;
};

export const getSeatReleaseStatus = (show, now = new Date()) => {
    const rows = show.screen?.rows || [];
    const totalCapacity = show.screen?.totalCapacity ?? rows.reduce((total, row) => total + row.seatCount, 0);
    const releaseSchedule = show.releaseSchedule || [];
    const orderedSeats = rows.flatMap(row =>
        Array.from({ length: row.seatCount }, (_, index) => `${row.label}${index + 1}`)
    );

    const releasedPercentage = releaseSchedule.reduce(
        (total, wave) => new Date(wave.releasesAt).getTime() <= now.getTime() ? total + wave.percentage : total,
        0
    );
    const releasedSeatCount = releaseSchedule.length === 0
        ? totalCapacity
        : Math.min(totalCapacity, Math.floor(totalCapacity * releasedPercentage / 100));
    const nextWave = releaseSchedule.find(wave => new Date(wave.releasesAt).getTime() > now.getTime()) || null;

    return {
        releasedSeatCount,
        lockedSeatCount: Math.max(0, totalCapacity - releasedSeatCount),
        lockedSeats: orderedSeats.slice(releasedSeatCount),
        nextReleaseAt: nextWave?.releasesAt || null,
    };
};
