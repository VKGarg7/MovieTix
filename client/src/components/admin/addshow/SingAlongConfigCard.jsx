import React from "react";
import { Music2Icon } from "lucide-react";

const SingAlongConfigCard = ({ enabled, movieTitle }) => {
  if (!enabled) return null;

  return (
    <section className="rounded-2xl border border-nebula-violet/25 bg-nebula-violet/[0.05] p-4">
      <div className="flex items-center gap-2.5">
        <span className="w-8 h-8 rounded-lg flex items-center justify-center bg-nebula-violet/15 border border-nebula-violet/30">
          <Music2Icon className="w-4 h-4 text-nebula-violet" />
        </span>
        <div>
          <p className="text-sm font-medium">Approved sing-along format</p>
          <p className="text-[11px] text-gray-500">
            {movieTitle || "Selected title"} was approved by the theater vote. Confirm the lyrics-overlay print before publishing.
          </p>
        </div>
      </div>
    </section>
  );
};

export default SingAlongConfigCard;
