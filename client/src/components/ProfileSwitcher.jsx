import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { UsersIcon, CheckIcon } from "lucide-react";
import { useAppContext } from "../context/useAppContext";
import MagneticButton from "./cinematic/MagneticButton";

const ProfileSwitcher = () => {
  const { axios, getToken, actingProfile, setActingProfile } = useAppContext();
  const [open, setOpen] = useState(false);
  const [subProfiles, setSubProfiles] = useState([]);

  useEffect(() => {
    const load = async () => {
      try {
        const { data } = await axios.get("/api/sub-profile", {
          headers: { Authorization: `Bearer ${await getToken()}` },
        });
        if (data.success) setSubProfiles(data.subProfiles);
      } catch {
        // silently ignore — profile switcher is non-critical UI
      }
    };
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (subProfiles.length === 0) return null;

  const activeName =
    actingProfile?.type === "sub"
      ? subProfiles.find((p) => p._id === actingProfile.subProfileId)?.name || "Kid"
      : "Parent";

  return (
    <div className="relative">
      <MagneticButton
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 h-10 px-4 rounded-full text-sm text-gray-300 hover:text-white bg-white/[0.05] border border-white/[0.08] backdrop-blur-xl cursor-pointer transition-colors"
        title="Switch profile"
      >
        <UsersIcon className="w-4 h-4 shrink-0" />
        <span className="truncate max-w-24">{activeName}</span>
      </MagneticButton>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.95 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="absolute right-0 mt-3 w-56 rounded-2xl backdrop-blur-2xl bg-black/80 border border-white/[0.1] p-2 shadow-[0_20px_60px_-15px_rgba(0,0,0,0.8)]"
          >
            <button
              onClick={() => {
                setActingProfile({ type: "parent" });
                setOpen(false);
              }}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm text-gray-200 hover:bg-white/10 cursor-pointer"
            >
              Parent
              {actingProfile?.type === "parent" && <CheckIcon className="w-4 h-4 text-primary" />}
            </button>
            {subProfiles.map((subProfile) => (
              <button
                key={subProfile._id}
                onClick={() => {
                  setActingProfile({ type: "sub", subProfileId: subProfile._id, subProfileDoc: subProfile });
                  setOpen(false);
                }}
                className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm text-gray-200 hover:bg-white/10 cursor-pointer"
              >
                {subProfile.name}
                {actingProfile?.type === "sub" && actingProfile.subProfileId === subProfile._id && (
                  <CheckIcon className="w-4 h-4 text-primary" />
                )}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default ProfileSwitcher;
