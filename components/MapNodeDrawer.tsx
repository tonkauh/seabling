"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type {
  CSSProperties,
  MouseEventHandler,
  PointerEventHandler,
} from "react";
import MapNodeIcon from "@/components/MapNodeIcon";
import type { MapNode } from "@/lib/supabaseClient";

type MapNodeDrawerProps = {
  node: MapNode;
  pinNumber: number;
  dragOffset: number;
  isDragging: boolean;
  onClose: () => void;
  onHandlePointerDown: PointerEventHandler<HTMLButtonElement>;
  onHandlePointerMove: PointerEventHandler<HTMLButtonElement>;
  onHandlePointerUp: PointerEventHandler<HTMLButtonElement>;
  onHandlePointerCancel: PointerEventHandler<HTMLButtonElement>;
  onHandleClick: MouseEventHandler<HTMLButtonElement>;
};

const CATEGORY_LABELS = {
  palm: "Venue",
  food: "Food",
  venue: "Live Stage",
  ticket: "Information",
  workshop: "Workshop",
  sponsor: "Sponsor",
  info: "Information",
  show: "Show",
} as const;

function getCategoryLabel(node: MapNode) {
  return (
    node.category?.trim() ||
    CATEGORY_LABELS[node.icon ?? "palm"] ||
    "Event Zone"
  );
}

export default function MapNodeDrawer({
  node,
  pinNumber,
  dragOffset,
  isDragging,
  onClose,
  onHandlePointerDown,
  onHandlePointerMove,
  onHandlePointerUp,
  onHandlePointerCancel,
  onHandleClick,
}: MapNodeDrawerProps) {
  const carouselRef = useRef<HTMLDivElement>(null);
  const [activeImage, setActiveImage] = useState(0);
  const gallery = Array.from(
    new Set(
      [node.image_url, ...(node.images ?? [])]
        .map((image) => image?.trim())
        .filter((image): image is string => Boolean(image)),
    ),
  );
  const category = getCategoryLabel(node);
  const categoryTag = category.replace(/[^a-zA-Z0-9]/g, "");

  useEffect(() => {
    setActiveImage(0);
    if (carouselRef.current) carouselRef.current.scrollLeft = 0;
  }, [node.id]);

  function updateActiveImage() {
    const carousel = carouselRef.current;
    if (!carousel) return;
    const slideWidth = carousel.clientWidth;
    if (!slideWidth) return;
    setActiveImage(
      Math.min(
        gallery.length - 1,
        Math.max(0, Math.round(carousel.scrollLeft / slideWidth)),
      ),
    );
  }

  return (
    <aside
      className="map-location-sheet seabling-location-card map-node-post"
      style={
        {
          "--map-drawer-drag-offset": `${dragOffset}px`,
          transition: isDragging ? "none" : undefined,
        } as CSSProperties
      }
      aria-labelledby="selected-location-title"
      aria-live="polite"
      role="dialog"
      aria-modal="true"
    >
      <button
        className="map-location-sheet__handle map-node-post__handle"
        type="button"
        aria-label="Close location drawer, or drag down to dismiss"
        onPointerDown={onHandlePointerDown}
        onPointerMove={onHandlePointerMove}
        onPointerUp={onHandlePointerUp}
        onPointerCancel={onHandlePointerCancel}
        onClick={onHandleClick}
      >
        <span />
      </button>

      <header className="map-node-post__header">
        <span className="map-node-post__avatar" aria-hidden="true">
          <MapNodeIcon name={node.icon} className="size-5" />
          <span>{String(pinNumber).padStart(2, "0")}</span>
        </span>
        <div className="map-node-post__identity">
          <p className="map-node-post__eyebrow">SEABLING · {category}</p>
          <h1 id="selected-location-title">{node.label}</h1>
          <p>{node.location?.trim() || "Venue location · Event map"}</p>
        </div>
        <button
          className="map-node-post__close"
          onClick={onClose}
          type="button"
          aria-label="Close location details"
        >
          <span aria-hidden="true">×</span>
        </button>
      </header>

      {gallery.length > 0 ? (
        <section
          className="map-node-post__media"
          aria-label={`${node.label} photos`}
        >
          <div
            ref={carouselRef}
            className="map-node-post__carousel"
            onScroll={updateActiveImage}
            aria-roledescription="carousel"
          >
            {gallery.map((image, index) => (
              <div
                className="map-node-post__slide"
                key={`${image}-${index}`}
                role="group"
                aria-roledescription="slide"
                aria-label={`${index + 1} of ${gallery.length}`}
              >
                <Image
                  src={image}
                  alt={`${node.label} photo ${index + 1}`}
                  width={1200}
                  height={800}
                  unoptimized
                  className="map-node-post__image"
                />
              </div>
            ))}
          </div>
          {gallery.length > 1 && (
            <>
              <span className="map-node-post__counter" aria-live="polite">
                {activeImage + 1}/{gallery.length}
              </span>
              <div className="map-node-post__dots" aria-hidden="true">
                {gallery.map((image, index) => (
                  <span
                    className={index === activeImage ? "is-active" : ""}
                    key={`${image}-dot-${index}`}
                  />
                ))}
              </div>
            </>
          )}
        </section>
      ) : (
        <div className="map-node-post__empty-media" aria-hidden="true">
          <MapNodeIcon name={node.icon} className="size-10" />
          <span>{category}</span>
        </div>
      )}

      <div className="map-node-post__content">
        <div className="map-node-post__badges">
          <span className="map-node-post__category">{category}</span>
          <span className="map-node-post__location">
            <span aria-hidden="true">⌖</span>
            {node.location?.trim() || "SEABLING venue"}
          </span>
        </div>

        <section className="map-node-post__about" aria-label="About this place">
          <h2>About</h2>
          <p>
            {node.description?.trim() ||
              "More details about this location are coming soon."}
          </p>
          <p className="map-node-post__hashtags">
            #SEABLING2026 <span>#{categoryTag || "EventZone"}</span>
          </p>
        </section>

        {node.agenda && node.agenda.length > 0 && (
          <section
            className="map-node-post__agenda"
            aria-labelledby="agenda-title"
          >
            <div className="map-node-post__section-heading">
              <div>
                <p className="map-node-post__eyebrow">DON’T MISS A MOMENT</p>
                <h2 id="agenda-title">Agenda</h2>
              </div>
              <span>{node.agenda.length} events</span>
            </div>
            <ol>
              {node.agenda.map((item, index) => (
                <li
                  className={`map-node-post__agenda-item ${
                    item.status === "ended" ? "is-ended" : ""
                  }`}
                  key={`${item.time}-${item.title}-${index}`}
                >
                  <div className="map-node-post__time">
                    {item.status === "live" && (
                      <span
                        className="map-node-post__live-dot"
                        aria-hidden="true"
                      />
                    )}
                    <span>{item.time}</span>
                  </div>
                  <div className="map-node-post__event">
                    <div className="map-node-post__event-title">
                      <h3>{item.title}</h3>
                      {item.status === "live" && (
                        <span className="map-node-post__live-label">
                          LIVE NOW
                        </span>
                      )}
                    </div>
                    {item.performer && <p>{item.performer}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </aside>
  );
}
