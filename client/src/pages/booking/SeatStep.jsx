import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "react-hot-toast";
import { ZoomInIcon, ZoomOutIcon, SparklesIcon } from "lucide-react";
import { useAppContext } from "../../context/useAppContext";
import { useBookingFlow } from "../../context/BookingFlowContext";
import SeatGrid, { SeatTypeLegend } from "../../components/SeatGrid";
import PillOptionSelector from "../../components/PillOptionSelector";
import CinemaScreen from "../../components/cinematic/CinemaScreen";
import StepHeader from "../../components/cinematic/StepHeader";
import StepNav from "../../components/cinematic/StepNav";
import { findBestAvailableSeats } from "../../lib/bestAvailableSeats";
import { getSeatTypeMeta } from "../../lib/seatTypeMeta";
import useSeatReleaseStatus from "../../hooks/useSeatReleaseStatus";
import SeatReleaseNotice from "../../components/SeatReleaseNotice";

const MAX_SEATS_PER_BOOKING = 5;
const ZOOM_LEVELS = [0.8, 1, 1.2, 1.4];

const currency = import.meta.env.VITE_CURRENCY;

const SeatStep = () => {
  const { axios, getToken, user } = useAppContext();
  const { state, patch, next, back } = useBookingFlow();
  const [bestSeatCount, setBestSeatCount] = useState(2);
  const [zoomIndex, setZoomIndex] = useState(1);
  const [hoveredSeat, setHoveredSeat] = useState(null);
  const [justAutoSelected, setJustAutoSelected] = useState(false);
  const [auction, setAuction] = useState(null);
  const [bidInput, setBidInput] = useState('');
  const [bidLoading, setBidLoading] = useState(false);
  const rows = state.time?.screen?.rows || [];
  const releaseStatus = useSeatReleaseStatus(state.time?.releaseSchedule, rows);
  const unavailableSeats = [...state.occupiedSeats, ...releaseStatus.lockedSeats];

  useEffect(() => {
    const load = async () => {
      try {
        const { data } = await axios.get(`/api/booking/seats/${state.time.showId}`);
        if (data.success) {
          patch({ occupiedSeats: data.occupiedSeats });
        } else {
          toast.error(data.message);
        }
      } catch (error) {
        console.log(error);
      }
    };
    if (state.time) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.time]);

  useEffect(() => {
    const loadAuction = async () => {
      try {
        const { data } = await axios.get(`/api/auction/show/${state.time.showId}`);
        if (data.success) setAuction(data.auction);
      } catch (error) {
        console.log(error);
      }
    };
    if (state.time) loadAuction();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.time]);

  const placeBid = async () => {
    if (!user) return toast.error("Please login to place a bid");
    const amount = parseFloat(bidInput);
    if (!Number.isFinite(amount) || amount <= 0) return toast.error("Enter a valid bid amount");
    if (auction?.highestBid && amount <= auction.highestBid) {
      return toast.error(`Bid must exceed the current highest bid of ${currency}${auction.highestBid}`);
    }

    setBidLoading(true);
    try {
      const { data } = await axios.post(
        `/api/auction/${auction._id}/bid`,
        { amount },
        { headers: { Authorization: `Bearer ${await getToken()}` } }
      );
      if (data.success) {
        setAuction((prev) => ({ ...prev, highestBid: data.highestBid, bidCount: (prev?.bidCount || 0) + 1 }));
        setBidInput('');
        toast.success("Bid placed!");
      }
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to place bid");
    }
    setBidLoading(false);
  };

  const handleSeatClick = (seatId) => {
    if (!state.selectedSeats.includes(seatId) && state.selectedSeats.length >= MAX_SEATS_PER_BOOKING) {
      return toast(`You can only select ${MAX_SEATS_PER_BOOKING} seats`);
    }
    if (state.occupiedSeats.includes(seatId)) {
      return toast("This seat is already occupied");
    }
    if (releaseStatus.lockedSeats.includes(seatId)) {
      return toast("This seat is reserved for a later ticket drop");
    }
    if (auction && seatId === auction.seatId) {
      return toast("This seat is up for silent auction — place a bid below instead");
    }
    setJustAutoSelected(false);
    patch({
      selectedSeats: state.selectedSeats.includes(seatId)
        ? state.selectedSeats.filter((s) => s !== seatId)
        : [...state.selectedSeats, seatId],
    });
  };

  const handleFindBestSeats = () => {
    const { seats, isFullMatch } = findBestAvailableSeats(rows, bestSeatCount, unavailableSeats);

    if (seats.length === 0) {
      return toast.error("No available seats found for this showtime");
    }
    patch({ selectedSeats: seats });
    setJustAutoSelected(true);
    if (isFullMatch) {
      toast.success(`Best available seats selected: ${seats.join(", ")}`);
    } else {
      toast(`No contiguous block of ${bestSeatCount} seats is available — selected the largest available block instead: ${seats.join(", ")}`);
    }
  };

  const hoveredRow = hoveredSeat ? rows.find((r) => r.label === hoveredSeat[0]) : null;
  const hoveredMeta = hoveredRow ? getSeatTypeMeta(hoveredRow.seatType) : null;
  const pricePerSeat = state.time?.computedPrice ?? state.time?.showPrice ?? 0;
  const ticketTotal = pricePerSeat * state.selectedSeats.length;

  return (
    <div className="flex w-full min-w-0 flex-col items-center">
      <div className="self-start w-full flex items-center justify-between flex-wrap gap-3">
        <StepHeader step={4} title="Select Your Seats" />
        <div className="flex items-center gap-1.5 mb-8">
          <button
            onClick={() => setZoomIndex((z) => Math.max(0, z - 1))}
            disabled={zoomIndex === 0}
            className="w-8 h-8 rounded-full border border-white/15 flex items-center justify-center hover:bg-white/5 transition-colors cursor-pointer disabled:opacity-30"
          >
            <ZoomOutIcon className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setZoomIndex((z) => Math.min(ZOOM_LEVELS.length - 1, z + 1))}
            disabled={zoomIndex === ZOOM_LEVELS.length - 1}
            className="w-8 h-8 rounded-full border border-white/15 flex items-center justify-center hover:bg-white/5 transition-colors cursor-pointer disabled:opacity-30"
          >
            <ZoomInIcon className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <CinemaScreen />

      <SeatTypeLegend />

      <div className="flex flex-col items-center gap-2 mt-5 text-sm">
        <div className="flex items-center gap-2">
          <span className="text-gray-400 text-xs">Seats:</span>
          <PillOptionSelector
            options={Array.from({ length: MAX_SEATS_PER_BOOKING }, (_, i) => i + 1)}
            value={bestSeatCount}
            onChange={setBestSeatCount}
            circular
          />
        </div>
        <button
          onClick={handleFindBestSeats}
          className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-primary rounded-full cursor-pointer active:scale-95 hover:bg-primary-dull transition-colors"
        >
          <SparklesIcon className="w-3.5 h-3.5" />
          Best Available Seats
        </button>
        <AnimatePresence>
          {justAutoSelected && state.selectedSeats.length > 0 && (
            <motion.p
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="text-[11px] text-nebula-cyan text-center max-w-xs"
            >
              Recommended seats selected based on view and availability
            </motion.p>
          )}
        </AnimatePresence>
      </div>

      <SeatReleaseNotice
        releaseSchedule={state.time?.releaseSchedule}
        lockedSeatCount={releaseStatus.lockedSeatCount}
        nextReleaseAt={releaseStatus.nextReleaseAt}
        nextWavePercentage={releaseStatus.nextWavePercentage}
        now={releaseStatus.now}
      />

      <div className="relative mt-4 w-full min-w-0 max-w-full">
        <SeatGrid
          rows={rows}
          seatScale={ZOOM_LEVELS[zoomIndex]}
          onSeatClick={handleSeatClick}
          seatState={(seatId) => ({
            selected: state.selectedSeats.includes(seatId),
            disabled: state.occupiedSeats.includes(seatId) || seatId === auction?.seatId,
            locked: releaseStatus.lockedSeats.includes(seatId),
            extraClass: seatId === auction?.seatId ? "ring-2 ring-amber-400 animate-pulse" : undefined,
          })}
          onSeatPreview={(seatId) => setHoveredSeat(seatId)}
        />

        <AnimatePresence>
          {hoveredSeat && hoveredMeta && !unavailableSeats.includes(hoveredSeat) && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="pointer-events-none absolute left-1/2 -translate-x-1/2 -top-10 glass-panel px-4 py-2 text-xs whitespace-nowrap z-10"
            >
              <span className="font-medium">Seat {hoveredSeat}</span>
              <span className="text-gray-400"> · {hoveredMeta.label} · {currency}{pricePerSeat}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {auction && (
        <div className="mt-6 w-full max-w-sm self-center glass-panel px-4 py-4 border border-amber-400/40">
          <p className="text-sm font-semibold text-amber-400">Silent Auction — Seat {auction.seatId}</p>
          <p className="text-xs text-gray-400 mt-1">
            Closes {new Date(auction.closesAt).toLocaleString()}
          </p>
          <p className="text-sm mt-2">
            Current highest bid: <span className="font-medium">{auction.highestBid ? `${currency}${auction.highestBid}` : "No bids yet"}</span>
            <span className="text-gray-400 text-xs ml-1">({auction.bidCount} bid{auction.bidCount === 1 ? "" : "s"})</span>
          </p>
          <div className="flex gap-2 mt-3">
            <input
              type="number"
              min="1"
              placeholder="Your bid amount"
              value={bidInput}
              onChange={(e) => setBidInput(e.target.value)}
              className="flex-1 glass-input"
            />
            <button
              onClick={placeBid}
              disabled={bidLoading}
              className="px-5 py-2.5 text-sm bg-amber-500 hover:bg-amber-400 text-black font-medium transition-colors rounded-full cursor-pointer disabled:opacity-50"
            >
              {bidLoading ? "..." : "Bid"}
            </button>
          </div>
        </div>
      )}

      <AnimatePresence>
        {state.selectedSeats.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            className="glass-panel mt-8 p-5 w-full max-w-sm self-center"
          >
            <p className="text-xs text-gray-400 mb-2">Selected seats</p>
            <div className="flex flex-wrap gap-1.5 mb-3">
              {state.selectedSeats.map((s) => (
                <span key={s} className="px-2.5 py-1 rounded-full text-xs bg-primary/20 border border-primary/40 text-primary font-medium">
                  {s}
                </span>
              ))}
            </div>
            <div className="flex items-center justify-between pt-3 border-t border-white/10">
              <span className="text-sm text-gray-400">Total</span>
              <motion.span key={ticketTotal} initial={{ scale: 1.15 }} animate={{ scale: 1 }} className="text-lg font-semibold">
                {currency}{ticketTotal}
              </motion.span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <StepNav
        onBack={back}
        onContinue={next}
        continueLabel="Continue to Food"
        disabled={state.selectedSeats.length === 0}
        className="mt-10 self-start"
      />
    </div>
  );
};

export default SeatStep;
