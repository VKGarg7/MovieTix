import React from "react";
import { LockKeyhole, TicketCheck } from "lucide-react";
import { formatReleaseCountdown } from "../hooks/useSeatReleaseStatus";

const SeatReleaseNotice = ({ releaseSchedule, lockedSeatCount, nextReleaseAt, nextWavePercentage, now }) => {
  if (!releaseSchedule?.length) return null;

  return (
    <div className="mt-4 flex w-full max-w-xl items-center justify-center gap-2 rounded-xl border border-nebula-amber/25 bg-nebula-amber/[0.06] px-4 py-3 text-center text-xs">
      {lockedSeatCount > 0 ? (
        <>
          <LockKeyhole className="h-4 w-4 shrink-0 text-nebula-amber" />
          <span className="text-gray-300">
            {lockedSeatCount} seats are held for later drops.
            {nextReleaseAt && <> Next {nextWavePercentage}% drop in <strong className="text-nebula-amber">{formatReleaseCountdown(nextReleaseAt, now)}</strong>.</>}
          </span>
        </>
      ) : (
        <>
          <TicketCheck className="h-4 w-4 shrink-0 text-nebula-cyan" />
          <span className="text-gray-300">All seats in the scheduled drops have been released.</span>
        </>
      )}
    </div>
  );
};

export default SeatReleaseNotice;
