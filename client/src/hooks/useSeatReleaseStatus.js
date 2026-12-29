import { useEffect, useMemo, useState } from "react";

const getStatus = (releaseSchedule, rows, now) => {
  const seats = (rows || []).flatMap((row) =>
    Array.from({ length: row.seatCount }, (_, index) => `${row.label}${index + 1}`)
  );
  const schedule = releaseSchedule || [];
  const releasedPercentage = schedule.reduce(
    (total, wave) => new Date(wave.releasesAt).getTime() <= now ? total + wave.percentage : total,
    0
  );
  const releasedSeatCount = schedule.length
    ? Math.min(seats.length, Math.floor(seats.length * releasedPercentage / 100))
    : seats.length;
  const nextWave = schedule.find((wave) => new Date(wave.releasesAt).getTime() > now);

  return {
    lockedSeats: seats.slice(releasedSeatCount),
    releasedSeatCount,
    lockedSeatCount: Math.max(0, seats.length - releasedSeatCount),
    nextReleaseAt: nextWave?.releasesAt || null,
    nextWavePercentage: nextWave?.percentage || null,
  };
};

export const formatReleaseCountdown = (releaseAt, now) => {
  const secondsLeft = Math.max(0, Math.ceil((new Date(releaseAt).getTime() - now) / 1000));
  const hours = Math.floor(secondsLeft / 3600);
  const minutes = Math.floor((secondsLeft % 3600) / 60);
  const seconds = secondsLeft % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
};

const useSeatReleaseStatus = (releaseSchedule, rows) => {
  const [now, setNow] = useState(Date.now());
  const hasSchedule = Boolean(releaseSchedule?.length);

  useEffect(() => {
    if (!hasSchedule) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasSchedule]);

  const status = useMemo(
    () => getStatus(releaseSchedule, rows, now),
    [releaseSchedule, rows, now]
  );

  return { ...status, now };
};

export default useSeatReleaseStatus;
