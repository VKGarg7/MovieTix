import React, { useEffect, useRef, useState } from "react";
import { XIcon, ImagePlusIcon, SkipForwardIcon, DownloadIcon, Share2Icon } from "lucide-react";
import toast from "react-hot-toast";
import { useAppContext } from "../context/useAppContext";
import { resolvePosterUrl } from "../lib/posterUrl";
import { dateFormat } from "../lib/dateFomat";
import { generatePhotoFrameImage } from "../lib/canvasShareImage";
import { downloadCsvBlob } from "../lib/downloadCsv";
import Modal from "./common/Modal";

const PhotoFrameModal = ({ booking, onClose }) => {
  const { image_base_url } = useAppContext();
  const [isGenerating, setIsGenerating] = useState(false);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [blob, setBlob] = useState(null);
  const fileInputRef = useRef(null);
  const previewUrlRef = useRef(null);

  const movie = booking?.show?.movie;
  const movieTitle = movie?.title || "";
  const posterUrl = resolvePosterUrl(movie?.poster_path, image_base_url);
  const showtime = booking?.show?.showDateTime ? dateFormat(booking.show.showDateTime) : "";

  useEffect(() => {
    previewUrlRef.current = previewUrl;
  }, [previewUrl]);

  useEffect(() => () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
  }, []);

  const runGeneration = async (selfieFile) => {
    setIsGenerating(true);
    try {
      const result = await generatePhotoFrameImage({
        movieTitle,
        theaterName: "",
        showtime,
        posterUrl,
        selfieFile,
      });
      if (!result.blob) {
        toast.error("Couldn't generate the image, please try again");
        setIsGenerating(false);
        return;
      }
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      const url = URL.createObjectURL(result.blob);
      setPreviewUrl(url);
      setBlob(result.blob);
    } catch (error) {
      console.error(error);
      toast.error("Couldn't generate the image, please try again");
    }
    setIsGenerating(false);
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (file) runGeneration(file);
  };

  const handleSkip = () => runGeneration(undefined);

  const handleDownload = () => {
    if (!blob) return;
    downloadCsvBlob(blob, `${movieTitle || "movietix"}-frame.png`.replace(/\s+/g, "-").toLowerCase());
  };

  const canShareFiles = typeof navigator !== "undefined" && navigator.canShare;

  const handleShare = async () => {
    if (!blob) return;
    try {
      const file = new File([blob], "photo-frame.png", { type: "image/png" });
      if (!navigator.canShare({ files: [file] })) {
        toast.error("Sharing images isn't supported on this device");
        return;
      }
      await navigator.share({ files: [file], title: movieTitle, text: `I'm watching ${movieTitle}!` });
    } catch {
      // user cancelled the native share sheet — not an error
    }
  };

  return (
    <Modal onClose={onClose} panelClassName="flex flex-col items-center">
      <div className="flex items-center justify-between w-full mb-4">
        <p className="text-sm font-medium">Generate Photo Frame</p>
        <button onClick={onClose} className="text-gray-400 hover:text-white cursor-pointer">
          <XIcon className="w-4 h-4" />
        </button>
      </div>

      {!previewUrl && (
        <div className="flex gap-3 w-full mb-4">
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isGenerating}
            className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm bg-primary rounded-full font-medium cursor-pointer disabled:opacity-50"
          >
            <ImagePlusIcon className="w-4 h-4" /> Add a selfie
          </button>
          <button
            onClick={handleSkip}
            disabled={isGenerating}
            className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm border border-white/15 hover:bg-white/5 rounded-full font-medium cursor-pointer disabled:opacity-50 transition-colors"
          >
            <SkipForwardIcon className="w-4 h-4" /> Skip
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="user"
            className="hidden"
            onChange={handleFileChange}
          />
        </div>
      )}

      {isGenerating && <p className="text-sm text-gray-400 py-8">Generating your frame...</p>}

      {previewUrl && !isGenerating && (
        <>
          <img src={previewUrl} alt="Generated photo frame" className="w-full rounded-xl mb-4" />
          <div className="flex gap-3 w-full">
            <button
              onClick={handleDownload}
              className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm bg-primary rounded-full font-medium cursor-pointer"
            >
              <DownloadIcon className="w-4 h-4" /> Download
            </button>
            {canShareFiles && (
              <button
                onClick={handleShare}
                className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm border border-white/15 hover:bg-white/5 rounded-full font-medium cursor-pointer transition-colors"
              >
                <Share2Icon className="w-4 h-4" /> Share
              </button>
            )}
          </div>
          <button
            onClick={() => {
              if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
              setPreviewUrl(null);
              setBlob(null);
            }}
            className="mt-3 text-xs text-gray-400 hover:text-white cursor-pointer transition-colors"
          >
            Try again
          </button>
        </>
      )}
    </Modal>
  );
};

export default PhotoFrameModal;
