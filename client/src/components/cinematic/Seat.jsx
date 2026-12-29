import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { playSeatSelect } from "../../lib/soundEngine";
import { SEAT_LIGHTING } from "../../lib/seatLighting";
import { LockKeyhole } from "lucide-react";

const Seat = ({ seatId, displayLabel = seatId, seatType, selected, disabled, locked, Icon, isAccessible, onClick, onFocus, onMouseEnter, buttonRef, tabIndex, ariaLabel, ariaSelected, onKeyDown, extraClass, seatSize = 32 }) => {
  const [ripples, setRipples] = useState([]);
  const lighting = SEAT_LIGHTING[seatType] || SEAT_LIGHTING.regular;

  const handleClick = (e) => {
    if (disabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const id = Date.now();
    setRipples((prev) => [...prev, { id, x: e.clientX - rect.left, y: e.clientY - rect.top }]);
    setTimeout(() => setRipples((prev) => prev.filter((r) => r.id !== id)), 650);
    playSeatSelect(!selected);
    onClick();
  };

  return (
    <motion.button
      ref={buttonRef}
      role="gridcell"
      type="button"
      tabIndex={tabIndex}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-selected={ariaSelected}
      onFocus={onFocus}
      onMouseEnter={onMouseEnter}
      onClick={handleClick}
      onKeyDown={onKeyDown}
      title={ariaLabel}
      whileHover={!disabled ? { y: -4, scale: 1.08 } : {}}
      whileTap={!disabled ? { scale: 0.9 } : {}}
      animate={selected ? { y: -3 } : { y: 0 }}
      transition={{ type: "spring", stiffness: 380, damping: 20 }}
      className={`relative h-full w-full min-w-3 rounded-t-xl rounded-b-md border flex items-center justify-center text-[9px] overflow-hidden
        cursor-pointer disabled:cursor-not-allowed
        ${locked ? "opacity-65 border-nebula-amber/50 bg-nebula-amber/10 text-nebula-amber" : disabled ? "opacity-30 grayscale border-white/10 bg-white/[0.02]" : lighting.border}
        ${selected ? "text-white bg-primary" : "bg-white/[0.04] text-gray-300"}
        before:absolute before:inset-x-1 before:top-1 before:h-1 before:rounded-full before:bg-white/15
        after:absolute after:inset-x-0.5 after:bottom-0 after:h-1 after:rounded-b-md after:bg-white/10
        ${extraClass || ""}
        focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white`}
      style={
        {
          height: `${seatSize}px`,
          minHeight: `${Math.min(seatSize, 12)}px`,
          maxWidth: `${seatSize}px`,
          ...(disabled
            ? {}
            : {
              boxShadow: selected
                ? `0 0 18px 2px ${lighting.selectedGlow}, inset 0 1px 0 rgba(255,255,255,0.15)`
                : `0 0 8px -2px ${lighting.glow}`,
            }),
        }
      }
    >
      <span className="relative z-[1] mt-0.5">{displayLabel}</span>
      {locked ? (
        <LockKeyhole aria-hidden="true" className="absolute inset-0 m-auto z-[1] h-3 w-3 text-nebula-amber" />
      ) : Icon && (
        <Icon
          aria-hidden="true"
          className={`absolute top-0.5 right-0.5 z-[1] w-2.5 h-2.5 rounded-full bg-[#0B0B10]/80 p-0.5 ${isAccessible ? "text-sky-300" : ""}`}
        />
      )}

      <AnimatePresence>
        {ripples.map((r) => (
          <motion.span
            key={r.id}
            initial={{ opacity: 0.6, scale: 0 }}
            animate={{ opacity: 0, scale: 4 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.6, ease: "easeOut" }}
            className="absolute rounded-full pointer-events-none"
            style={{
              left: r.x,
              top: r.y,
              width: 8,
              height: 8,
              marginLeft: -4,
              marginTop: -4,
              background: selected ? "rgba(255,255,255,0.8)" : lighting.selectedGlow,
            }}
          />
        ))}
      </AnimatePresence>
    </motion.button>
  );
};

export default Seat;
