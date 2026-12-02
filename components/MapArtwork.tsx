"use client";

import { useEffect, useRef } from "react";
import type { RefObject } from "react";

const MAP_URL = "/map-4k.png";

export default function MapArtwork({
  canvasRef,
  imageRef,
  onImageLoad,
  onError,
  className = "",
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  imageRef: RefObject<HTMLImageElement | null>;
  onImageLoad: () => void;
  onError: (message: string) => void;
  className?: string;
}) {
  const callbacksRef = useRef({ onError, onImageLoad });

  useEffect(() => {
    callbacksRef.current = { onError, onImageLoad };
  }, [onError, onImageLoad]);

  useEffect(() => {
    if (!canvasRef.current) return;

    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      imageRef.current = image;
      callbacksRef.current.onImageLoad();
    };
    image.onerror = () => {
      callbacksRef.current.onError(
        "Could not load map artwork. Check your connection and refresh the page.",
      );
    };
    image.src = MAP_URL;

    return () => {
      image.onload = null;
      image.onerror = null;
      if (imageRef.current === image) imageRef.current = null;
    };
  }, [canvasRef, imageRef]);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      role="img"
      aria-label="SEABLING festival venue map"
    />
  );
}
