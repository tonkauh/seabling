"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, PointerEvent } from "react";
import { isMapNode, supabase } from "@/lib/supabaseClient";
import type { AgendaItem, MapNode } from "@/lib/supabaseClient";
import { useMapCanvasSize } from "@/lib/useMapCanvasSize";
import MapArtwork from "@/components/MapArtwork";
import { useMapCamera } from "@/lib/useMapCamera";
import MapNodeIcon, { MAP_NODE_ICON_OPTIONS } from "@/components/MapNodeIcon";

type DragState = {
  nodeId: string;
  pointerId: number;
  startX: number;
  startY: number;
  offsetXPercent: number;
  offsetYPercent: number;
  didMove: boolean;
};
type Coordinates = Pick<MapNode, "x_percent" | "y_percent">;
type SavedNode = Pick<
  MapNode,
  | "label"
  | "description"
  | "image_url"
  | "images"
  | "agenda"
  | "category"
  | "location"
  | "icon"
  | "pin_number"
  | "x_percent"
  | "y_percent"
>;
type CropSource = { file: File; url: string; nodeId: string };
type CropOffset = { x: number; y: number };
type CropPointer = {
  pointerId: number;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
};

const MAP_IMAGE_BUCKET = "map-node-images";
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const IMAGE_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

function clampPercent(value: number) {
  return Math.min(100, Math.max(0, value));
}

function getCropOverflow(
  image: HTMLImageElement,
  width: number,
  height: number,
  zoom: number,
) {
  const scale = Math.max(
    width / image.naturalWidth,
    height / image.naturalHeight,
  );
  return {
    x: Math.max(0, (image.naturalWidth * scale * zoom - width) / 2),
    y: Math.max(0, (image.naturalHeight * scale * zoom - height) / 2),
  };
}

function getMapImagePath(imageUrl: string | null | undefined) {
  if (!imageUrl) return null;

  const prefix = `/storage/v1/object/public/${MAP_IMAGE_BUCKET}/`;
  const prefixIndex = imageUrl.indexOf(prefix);
  if (prefixIndex === -1) return null;
  return (
    imageUrl
      .slice(prefixIndex + prefix.length)
      .split(/[?#]/, 1)[0] || null
  );
}

export default function MapEditorPage() {
  const { viewportRef, canvasStyle } = useMapCanvasSize();
  const {
    cameraLayerRef,
    canvasRef,
    mapImageRef,
    onMapImageLoad,
    viewportProps,
    resetCamera,
    getMapPoint,
  } = useMapCamera(viewportRef);
  const dragRef = useRef<DragState | null>(null);
  const cropViewportRef = useRef<HTMLDivElement>(null);
  const cropPointerRef = useRef<CropPointer | null>(null);
  const originalNodesRef = useRef(new Map<string, SavedNode>());
  const uploadedImagePathsRef = useRef(new Map<string, Set<string>>());
  const [nodes, setNodes] = useState<MapNode[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [editorPanelExpanded, setEditorPanelExpanded] = useState(false);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  const [usernameInput, setUsernameInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [cropSource, setCropSource] = useState<CropSource | null>(null);
  const [cropImage, setCropImage] = useState<HTMLImageElement | null>(null);
  const [cropZoom, setCropZoom] = useState(1);
  const [cropOffset, setCropOffset] = useState<CropOffset>({ x: 0, y: 0 });
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setIsUnlocked(sessionStorage.getItem("seabling_admin") === "true");
    setSessionReady(true);
  }, []);

  useEffect(() => {
    if (!cropSource) {
      setCropImage(null);
      return;
    }

    let active = true;
    const image = new window.Image();
    image.onload = () => {
      if (active) setCropImage(image);
    };
    image.onerror = () => {
      if (active) {
        setError("Could not open this image. Please choose another file.");
        setCropSource(null);
      }
    };
    image.src = cropSource.url;

    return () => {
      active = false;
      URL.revokeObjectURL(cropSource.url);
    };
  }, [cropSource]);

  const selectedNode =
    nodes.find((node) => node.id === selectedNodeId) ?? null;
  const cropPreviewBounds = cropViewportRef.current?.getBoundingClientRect();
  const cropPreviewScale =
    cropImage && cropPreviewBounds
      ? Math.max(
          cropPreviewBounds.width / cropImage.naturalWidth,
          cropPreviewBounds.height / cropImage.naturalHeight,
        ) * cropZoom
      : null;
  const dirtyNodeCount = nodes.filter((node) => {
    const original = originalNodesRef.current.get(node.id);
    return (
      !original ||
      original.label !== node.label ||
      original.description !== (node.description ?? "") ||
      original.image_url !== (node.image_url ?? null) ||
      JSON.stringify(original.images) !== JSON.stringify(node.images ?? []) ||
      JSON.stringify(original.agenda) !== JSON.stringify(node.agenda ?? []) ||
      original.category !== (node.category ?? "") ||
      original.location !== (node.location ?? "") ||
      original.icon !== (node.icon ?? "palm") ||
      original.pin_number !== (node.pin_number ?? 0) ||
      original.x_percent !== node.x_percent ||
      original.y_percent !== node.y_percent
    );
  }).length;

  useEffect(() => {
    if (!isUnlocked) {
      setNodes([]);
      originalNodesRef.current.clear();
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);
    void (async () => {
      const { data, error: queryError } = await supabase
        .from("map_nodes")
        .select("*");
      if (!active) return;
      if (queryError) {
        setError(`Could not load map nodes: ${queryError.message}`);
        setLoading(false);
        return;
      }

      const fetchedNodes: MapNode[] = [];
      for (const value of data) {
        const candidate: unknown = value;
        if (!isMapNode(candidate)) {
          setError(
            "The map_nodes table must contain id, label, x_percent, and y_percent columns with valid values.",
          );
          setLoading(false);
          return;
        }
        fetchedNodes.push(candidate);
      }

      const numberedNodes = fetchedNodes.map((node, index) => ({
        ...node,
        pin_number: node.pin_number ?? index + 1,
      }));
      originalNodesRef.current = new Map(
        numberedNodes.map((node) => [
          node.id,
          {
            label: node.label,
            description: node.description ?? "",
            image_url: node.image_url ?? null,
            images: [...(node.images ?? [])],
            agenda: (node.agenda ?? []).map((item) => ({ ...item })),
            category: node.category ?? "",
            location: node.location ?? "",
            icon: node.icon ?? "palm",
            pin_number: node.pin_number,
            x_percent: node.x_percent,
            y_percent: node.y_percent,
          },
        ]),
      );
      setNodes(numberedNodes);
      setSelectedNodeId(numberedNodes[0]?.id ?? null);
      setLoading(false);
    })().catch((queryError: unknown) => {
      if (!active) return;
      setError(
        queryError instanceof Error
          ? `Could not load map nodes: ${queryError.message}`
          : "Could not load map nodes.",
      );
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [isUnlocked]);

  const updatePosition = useCallback(
    (nodeId: string, coordinates: Coordinates) => {
      setNodes((current) =>
        current.map((node) =>
          node.id === nodeId ? { ...node, ...coordinates } : node,
        ),
      );
    },
    [],
  );

  const positionFromPointer = useCallback(
    (event: PointerEvent<Element>): Coordinates | null => {
      const canvas = cameraLayerRef.current;
      if (!canvas) return null;
      const point = getMapPoint(event.clientX, event.clientY);
      const baseWidth = Number(canvas.dataset.mapBaseWidth);
      const baseHeight = Number(canvas.dataset.mapBaseHeight);
      if (
        !point ||
        !Number.isFinite(baseWidth) ||
        !Number.isFinite(baseHeight) ||
        baseWidth <= 0 ||
        baseHeight <= 0
      ) {
        return null;
      }

      return {
        x_percent: (point.x / baseWidth) * 100,
        y_percent: (point.y / baseHeight) * 100,
      };
    },
    [cameraLayerRef, getMapPoint],
  );

  function handlePointerDown(
    event: PointerEvent<HTMLButtonElement>,
    nodeId: string,
  ) {
    if (event.button !== 0) return;
    const node = nodes.find((item) => item.id === nodeId);
    const pointerPosition = positionFromPointer(event);
    if (!node || !pointerPosition) return;

    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      nodeId,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetXPercent: node.x_percent - pointerPosition.x_percent,
      offsetYPercent: node.y_percent - pointerPosition.y_percent,
      didMove: false,
    };
    setSelectedNodeId(nodeId);
  }

  function handlePointerMove(event: PointerEvent<Element>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    if (
      !drag.didMove &&
      Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 8
    ) {
      return;
    }
    drag.didMove = true;
    const pointerPosition = positionFromPointer(event);
    if (pointerPosition) {
      updatePosition(drag.nodeId, {
        x_percent: clampPercent(
          pointerPosition.x_percent + drag.offsetXPercent,
        ),
        y_percent: clampPercent(
          pointerPosition.y_percent + drag.offsetYPercent,
        ),
      });
    }
  }

  function handlePointerUp(event: PointerEvent<Element>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    if (drag.didMove) {
      const pointerPosition = positionFromPointer(event);
      if (pointerPosition) {
        updatePosition(drag.nodeId, {
          x_percent: clampPercent(
            pointerPosition.x_percent + drag.offsetXPercent,
          ),
          y_percent: clampPercent(
            pointerPosition.y_percent + drag.offsetYPercent,
          ),
        });
      }
    }
    dragRef.current = null;
    // Release capture if the element still holds it
    if ("releasePointerCapture" in event.currentTarget) {
      try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* already released */ }
    }
  }

  function updateCoordinate(
    nodeId: string,
    coordinate: keyof Coordinates,
    value: string,
  ) {
    if (value.trim() === "") return;
    const parsedValue = Number(value);
    if (!Number.isFinite(parsedValue)) return;

    const node = nodes.find((item) => item.id === nodeId);
    if (!node) return;
    updatePosition(nodeId, {
      x_percent:
        coordinate === "x_percent"
          ? clampPercent(parsedValue)
          : node.x_percent,
      y_percent:
        coordinate === "y_percent"
          ? clampPercent(parsedValue)
          : node.y_percent,
    });
  }

  function updateLabel(nodeId: string, label: string) {
    setNodes((current) =>
      current.map((node) => (node.id === nodeId ? { ...node, label } : node)),
    );
  }

  function updateDescription(nodeId: string, description: string) {
    setNodes((current) =>
      current.map((node) =>
        node.id === nodeId ? { ...node, description } : node,
      ),
    );
  }

  function updateFeedDetails(
    nodeId: string,
    details: Partial<
      Pick<MapNode, "images" | "agenda" | "category" | "location">
    >,
  ) {
    setNodes((current) =>
      current.map((node) =>
        node.id === nodeId ? { ...node, ...details } : node,
      ),
    );
  }

  function updateAgendaItem(
    nodeId: string,
    index: number,
    updates: Partial<AgendaItem>,
  ) {
    const node = nodes.find((item) => item.id === nodeId);
    if (!node) return;
    const agenda = [...(node.agenda ?? [])];
    agenda[index] = { ...agenda[index], ...updates };
    updateFeedDetails(nodeId, { agenda });
  }

  function updateIcon(nodeId: string, icon: NonNullable<MapNode["icon"]>) {
    setNodes((current) =>
      current.map((node) => (node.id === nodeId ? { ...node, icon } : node)),
    );
  }

  function updatePinNumber(nodeId: string, value: string) {
    if (value === "") {
      setNodes((current) =>
        current.map((node) =>
          node.id === nodeId ? { ...node, pin_number: null } : node,
        ),
      );
      return;
    }
    const pinNumber = Number(value);
    if (!Number.isInteger(pinNumber) || pinNumber < 0 || pinNumber > 999) {
      return;
    }

    setNodes((current) =>
      current.map((node) =>
        node.id === nodeId ? { ...node, pin_number: pinNumber } : node,
      ),
    );
  }

  function adjustPinNumber(node: MapNode, amount: number) {
    const current = node.pin_number ?? 0;
    updatePinNumber(
      node.id,
      String(Math.min(999, Math.max(0, current + amount))),
    );
  }

  async function handleImageUpload(
    event: ChangeEvent<HTMLInputElement>,
    nodeId: string,
  ) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    if (!Object.hasOwn(IMAGE_TYPES, file.type)) {
      setError("Choose a JPG, PNG, or WebP image.");
      input.value = "";
      return;
    }
    if (file.size > MAX_IMAGE_SIZE) {
      setError("Images must be 5 MB or smaller.");
      input.value = "";
      return;
    }

    setCropZoom(1);
    setCropOffset({ x: 0, y: 0 });
    setCropSource({ file, url: URL.createObjectURL(file), nodeId });
    setError(null);
    setMessage(null);
    input.value = "";
  }

  function handleCropPointerDown(event: PointerEvent<HTMLDivElement>) {
    const viewport = cropViewportRef.current;
    if (event.button !== 0 || !cropImage || !viewport) return;
    const bounds = viewport.getBoundingClientRect();
    const overflow = getCropOverflow(
      cropImage,
      bounds.width,
      bounds.height,
      cropZoom,
    );
    if (overflow.x < 1 && overflow.y < 1) return;

    event.currentTarget.setPointerCapture(event.pointerId);
    cropPointerRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: cropOffset.x,
      offsetY: cropOffset.y,
    };
  }

  function handleCropPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = cropPointerRef.current;
    const viewport = cropViewportRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !viewport || !cropImage)
      return;

    const bounds = viewport.getBoundingClientRect();
    const overflow = getCropOverflow(
      cropImage,
      bounds.width,
      bounds.height,
      cropZoom,
    );
    setCropOffset({
      x: Math.max(
        -overflow.x,
        Math.min(overflow.x, drag.offsetX + event.clientX - drag.startX),
      ),
      y: Math.max(
        -overflow.y,
        Math.min(overflow.y, drag.offsetY + event.clientY - drag.startY),
      ),
    });
  }

  function handleCropPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (cropPointerRef.current?.pointerId === event.pointerId) {
      cropPointerRef.current = null;
    }
  }

  function updateCropZoom(value: number) {
    const viewport = cropViewportRef.current;
    if (!viewport || !cropImage) {
      setCropZoom(value);
      return;
    }

    const bounds = viewport.getBoundingClientRect();
    const overflow = getCropOverflow(
      cropImage,
      bounds.width,
      bounds.height,
      value,
    );
    setCropOffset((current) => ({
      x: Math.max(-overflow.x, Math.min(overflow.x, current.x)),
      y: Math.max(-overflow.y, Math.min(overflow.y, current.y)),
    }));
    setCropZoom(value);
  }

  async function uploadCroppedImage(nodeId: string) {
    const viewport = cropViewportRef.current;
    if (!cropSource || !cropImage || !viewport || uploadingImage) return;

    setUploadingImage(true);
    setError(null);
    setMessage(null);
    try {
      const bounds = viewport.getBoundingClientRect();
      const baseScale = Math.max(
        bounds.width / cropImage.naturalWidth,
        bounds.height / cropImage.naturalHeight,
      );
      const sourceWidth = bounds.width / (baseScale * cropZoom);
      const sourceHeight = bounds.height / (baseScale * cropZoom);
      const sourceX = Math.max(
        0,
        Math.min(
          cropImage.naturalWidth - sourceWidth,
          cropImage.naturalWidth / 2 -
            cropOffset.x / (baseScale * cropZoom),
        ),
      );
      const sourceY = Math.max(
        0,
        Math.min(
          cropImage.naturalHeight - sourceHeight,
          cropImage.naturalHeight / 2 -
            cropOffset.y / (baseScale * cropZoom),
        ),
      );
      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = 800;
      const context = canvas.getContext("2d");
      if (!context) {
        setError("Could not prepare the cropped image. Please try again.");
        return;
      }
      context.drawImage(
        cropImage,
        sourceX,
        sourceY,
        sourceWidth,
        sourceHeight,
        0,
        0,
        canvas.width,
        canvas.height,
      );

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/webp", 0.9),
      );
      if (!blob) {
        setError("Could not create the cropped image. Please try again.");
        return;
      }

      const file = new File(
        [blob],
        `${cropSource.file.name.replace(/\.[^.]+$/, "")}-crop.webp`,
        { type: "image/webp" },
      );
      const extension = IMAGE_TYPES[file.type as keyof typeof IMAGE_TYPES];
      const path = `${nodeId}/${crypto.randomUUID()}.${extension}`;
      const { data, error: uploadError } = await supabase.storage
        .from(MAP_IMAGE_BUCKET)
        .upload(path, file, {
          cacheControl: "3600",
          contentType: file.type,
          upsert: false,
        });

      if (uploadError) {
        setError(`Could not upload image: ${uploadError.message}`);
        return;
      }

      const { data: publicUrl } = supabase.storage
        .from(MAP_IMAGE_BUCKET)
        .getPublicUrl(data.path);
      const uploadedPaths =
        uploadedImagePathsRef.current.get(nodeId) ?? new Set<string>();
      uploadedPaths.add(data.path);
      uploadedImagePathsRef.current.set(nodeId, uploadedPaths);
      setNodes((current) =>
        current.map((node) =>
          node.id === nodeId
            ? { ...node, image_url: publicUrl.publicUrl }
            : node,
        ),
      );
      setMessage("Image uploaded. Save changes to publish it on the map.");
      setCropSource(null);
    } catch (uploadError: unknown) {
      setError(
        uploadError instanceof Error
          ? `Could not upload image: ${uploadError.message}`
          : "Could not upload image.",
      );
    } finally {
      setUploadingImage(false);
    }
  }

  function removeSelectedImage(nodeId: string) {
    setNodes((current) =>
      current.map((node) =>
        node.id === nodeId ? { ...node, image_url: null } : node,
      ),
    );
    setMessage("Image removal is pending. Save changes to confirm.");
    setError(null);
  }

  async function addPin() {
    if (saving || loading) return;

    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const { data, error: insertError } = await supabase
        .from("map_nodes")
        .insert({
          label: "New pin",
          description: "",
          images: [],
          agenda: [],
          category: "",
          location: "",
          icon: "palm",
          pin_number: Math.min(
            999,
            Math.max(0, ...nodes.map((node) => node.pin_number ?? 0)) + 1,
          ),
          x_percent: 50,
          y_percent: 50,
        })
        .select("*")
        .single();

      if (insertError) {
        setError(`Could not add pin: ${insertError.message}`);
        return;
      }

      const candidate: unknown = data;
      if (!isMapNode(candidate)) {
        setError("The new pin was saved, but its returned data is invalid.");
        return;
      }

      originalNodesRef.current.set(candidate.id, {
        label: candidate.label,
        description: candidate.description ?? "",
        image_url: candidate.image_url ?? null,
        images: [...(candidate.images ?? [])],
        agenda: (candidate.agenda ?? []).map((item) => ({ ...item })),
        category: candidate.category ?? "",
        location: candidate.location ?? "",
        icon: candidate.icon ?? "palm",
        pin_number: candidate.pin_number ?? nodes.length + 1,
        x_percent: candidate.x_percent,
        y_percent: candidate.y_percent,
      });
      setNodes((current) => [...current, candidate]);
      setSelectedNodeId(candidate.id);
      setMessage("Pin added. Set its name and position, then save changes.");
    } catch (insertError: unknown) {
      setError(
        insertError instanceof Error
          ? `Could not add pin: ${insertError.message}`
          : "Could not add pin.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function deleteSelectedPin() {
    if (!selectedNode || saving) return;
    if (!window.confirm(`Delete the "${selectedNode.label}" pin?`)) return;

    const deletedNode = selectedNode;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const imagePaths = new Set(
        [
          getMapImagePath(deletedNode.image_url),
          ...Array.from(uploadedImagePathsRef.current.get(deletedNode.id) ?? []),
        ].filter((path): path is string => Boolean(path)),
      );
      const { data, error: deleteError } = await supabase
        .from("map_nodes")
        .delete()
        .eq("id", deletedNode.id)
        .select("id")
        .maybeSingle();

      if (deleteError) {
        setError(`Could not delete pin: ${deleteError.message}`);
        return;
      }
      if (!data) {
        setError(
          "Could not delete pin. Check that the anon role has DELETE permission for map_nodes.",
        );
        return;
      }

      originalNodesRef.current.delete(deletedNode.id);
      uploadedImagePathsRef.current.delete(deletedNode.id);
      setNodes((current) =>
        current.filter((node) => node.id !== deletedNode.id),
      );
      setSelectedNodeId((current) =>
        current === deletedNode.id
          ? nodes.find((node) => node.id !== deletedNode.id)?.id ?? null
          : current,
      );
      if (imagePaths.size > 0) {
        const { error: imageError } = await supabase.storage
          .from(MAP_IMAGE_BUCKET)
          .remove(Array.from(imagePaths));
        if (imageError) {
          setMessage(
            `Deleted "${deletedNode.label}", but its photo could not be removed: ${imageError.message}`,
          );
          return;
        }
      }
      setMessage(`Deleted "${deletedNode.label}".`);
    } catch (deleteError: unknown) {
      setError(
        deleteError instanceof Error
          ? `Could not delete pin: ${deleteError.message}`
          : "Could not delete pin.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthError(null);
    try {
      const { data, error: loginError } = await supabase
        .from("admin_users")
        .select("id")
        .eq("username", usernameInput.trim())
        .eq("password", passwordInput.trim())
        .maybeSingle();

      if (loginError) {
        setAuthError(`Could not check admin credentials: ${loginError.message}`);
        return;
      }

      if (!data) {
        setAuthError("Invalid Username or Password");
        return;
      }

      sessionStorage.setItem("seabling_admin", "true");
      setIsUnlocked(true);
      setSessionReady(true);
      setAuthError(null);
      setUsernameInput("");
      setPasswordInput("");
    } catch (loginError: unknown) {
      setAuthError(
        loginError instanceof Error
          ? loginError.message
          : "Could not sign in. Please try again.",
      );
    }
  }

  function handleSignOut() {
    sessionStorage.removeItem("seabling_admin");
    setIsUnlocked(false);
    setNodes([]);
    originalNodesRef.current.clear();
    setError(null);
    setMessage(null);
  }

  async function savePositions() {
    if (nodes.some((node) => node.pin_number == null)) {
      setError("Enter a pin number from 0 to 999.");
      setMessage(null);
      return;
    }

    if (nodes.some((node) => !node.label.trim())) {
      setError("Pin names cannot be empty.");
      setMessage(null);
      return;
    }

    if (
      nodes.some((node) =>
        node.agenda?.some((item) => !item.time.trim() || !item.title.trim()),
      )
    ) {
      setError("Every agenda event needs a time and title.");
      setMessage(null);
      return;
    }

    const changedNodes = nodes.filter((node) => {
      const original = originalNodesRef.current.get(node.id);
      return (
        !original ||
        original.label !== node.label ||
        original.description !== (node.description ?? "") ||
        original.image_url !== (node.image_url ?? null) ||
        JSON.stringify(original.images) !== JSON.stringify(node.images ?? []) ||
        JSON.stringify(original.agenda) !== JSON.stringify(node.agenda ?? []) ||
        original.category !== (node.category ?? "") ||
        original.location !== (node.location ?? "") ||
        original.icon !== (node.icon ?? "palm") ||
        original.pin_number !== (node.pin_number ?? 0) ||
        original.x_percent !== node.x_percent ||
        original.y_percent !== node.y_percent
      );
    });
    if (changedNodes.length === 0) {
      setMessage("All node details and positions are already saved.");
      setError(null);
      return;
    }

    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      const results = await Promise.all(
        changedNodes.map(async (node) => {
          const { data, error: updateError } = await supabase
            .from("map_nodes")
            .update({
              label: node.label,
              description: node.description ?? "",
              image_url: node.image_url ?? null,
              images: node.images ?? [],
              agenda: node.agenda ?? [],
              category: node.category ?? "",
              location: node.location ?? "",
              icon: node.icon ?? "palm",
              pin_number: node.pin_number ?? 0,
              x_percent: node.x_percent,
              y_percent: node.y_percent,
            })
            .eq("id", node.id)
            .select("id")
            .maybeSingle();
          return { node, data, error: updateError };
        }),
      );

      const saved = results.filter(({ data, error: updateError }) => {
        return data !== null && updateError === null;
      });
      const failed = results.filter(({ data, error: updateError }) => {
        return data === null || updateError !== null;
      });
      const obsoleteImagePaths = new Set<string>();
      for (const { node } of saved) {
        const previousUrl = originalNodesRef.current.get(node.id)?.image_url;
        const previousPath = getMapImagePath(previousUrl);
        const nextPath = getMapImagePath(node.image_url);
        if (previousPath && previousUrl !== (node.image_url ?? null)) {
          obsoleteImagePaths.add(previousPath);
        }
        for (const uploadedPath of uploadedImagePathsRef.current.get(node.id) ??
          []) {
          if (uploadedPath !== nextPath) obsoleteImagePaths.add(uploadedPath);
        }
        uploadedImagePathsRef.current.delete(node.id);
      }

      for (const { node } of saved) {
        originalNodesRef.current.set(node.id, {
          label: node.label,
          description: node.description ?? "",
          image_url: node.image_url ?? null,
          images: [...(node.images ?? [])],
          agenda: (node.agenda ?? []).map((item) => ({ ...item })),
          category: node.category ?? "",
          location: node.location ?? "",
          icon: node.icon ?? "palm",
          pin_number: node.pin_number ?? 0,
          x_percent: node.x_percent,
          y_percent: node.y_percent,
        });
      }
      let imageCleanupError: string | null = null;
      if (obsoleteImagePaths.size > 0) {
        const { error: removeError } = await supabase.storage
          .from(MAP_IMAGE_BUCKET)
          .remove(Array.from(obsoleteImagePaths));
        if (removeError) imageCleanupError = removeError.message;
      }

      if (failed.length > 0) {
        const detail = failed.find(({ error: updateError }) => updateError)
          ?.error?.message;
        setError(
          `Could not save ${failed.length} of ${changedNodes.length} node change(s).${detail ? ` ${detail}` : ""}${imageCleanupError ? ` Previous image cleanup also failed: ${imageCleanupError}` : ""}`,
        );
        return;
      }
      if (imageCleanupError) {
        setError(
          `Changes were saved, but an old image could not be removed: ${imageCleanupError}`,
        );
        return;
      }
      setMessage(`Saved ${saved.length} node change(s).`);
    } catch (saveError: unknown) {
      setError(
        saveError instanceof Error
          ? `Could not save node positions: ${saveError.message}`
          : "Could not save node positions.",
      );
    } finally {
      setSaving(false);
    }
  }

  const adminPanel = isUnlocked ? (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain pb-2">
        <div className="grid gap-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold tracking-[0.18em] text-emerald-800">
            SEABLING · MAP EDITOR
          </p>
          <h1 className="mt-1 text-xl font-semibold">Edit location</h1>
          <p className="mt-1 text-sm leading-relaxed text-stone-500">
            Choose a pin to update its details or move it on the map.
          </p>
        </div>
        {selectedNode && (
          <span className="shrink-0 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
            {nodes.findIndex((node) => node.id === selectedNode.id) + 1} /{" "}
            {nodes.length}
          </span>
        )}
      </div>

      <div className="grid gap-3">
        {nodes.length > 0 && (
          <label className="grid gap-1.5 text-xs font-semibold text-stone-600">
            Selected location
            <select
              className="min-h-12 w-full rounded-xl border border-stone-200 bg-stone-50 px-3 text-base font-medium text-[#263d35] outline-none transition focus:border-emerald-700 focus:ring-4 focus:ring-emerald-800/10"
              value={selectedNodeId ?? ""}
              onChange={(event) => setSelectedNodeId(event.target.value)}
            >
              {nodes.map((node) => (
                <option key={node.id} value={node.id}>
                  {node.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {loading ? (
        <p role="status">Loading map nodes…</p>
      ) : nodes.length === 0 ? (
        <p className="rounded-xl bg-stone-50 p-4 text-sm text-stone-600">
          No pins yet. Add one to start.
        </p>
      ) : selectedNode ? (
        <section
          className="grid gap-4 rounded-2xl border border-stone-200 bg-stone-50/80 p-4 sm:p-5"
          aria-label={`${selectedNode.label} details and position`}
        >
          <label className="grid gap-1.5 text-xs font-semibold text-stone-600">
            Location name
            <input
              className="min-h-12 w-full rounded-xl border border-stone-200 bg-white px-3 text-base font-medium text-[#263d35] outline-none transition placeholder:text-stone-400 focus:border-emerald-700 focus:ring-4 focus:ring-emerald-800/10"
              type="text"
              maxLength={100}
              value={selectedNode.label}
              onChange={(event) =>
                updateLabel(selectedNode.id, event.target.value)
              }
            />
          </label>

          <fieldset className="grid gap-2">
            <legend className="text-xs font-semibold text-stone-600">
              Pin icon
            </legend>
            <div className="grid grid-cols-4 gap-1.5">
              {MAP_NODE_ICON_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  className={`grid place-items-center gap-1 rounded-xl border px-1 py-2.5 text-[10px] font-semibold leading-tight transition ${
                    (selectedNode.icon ?? "palm") === option.value
                      ? "border-emerald-700 bg-emerald-50 text-emerald-900 ring-2 ring-emerald-700/15"
                      : "border-stone-200 bg-white text-stone-600 hover:border-emerald-600/50 hover:bg-emerald-50/60"
                  }`}
                  type="button"
                  aria-pressed={(selectedNode.icon ?? "palm") === option.value}
                  onClick={() => updateIcon(selectedNode.id, option.value)}
                >
                  <MapNodeIcon name={option.value} className="size-5 shrink-0" />
                  <span className="w-full truncate text-center">{option.label}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <label className="grid gap-1.5 text-xs font-semibold text-stone-600">
            Pin number
            <span className="seabling-number-control">
              <button
                type="button"
                aria-label="Decrease pin number"
                disabled={(selectedNode.pin_number ?? 0) <= 0}
                onClick={() => adjustPinNumber(selectedNode, -1)}
              >
                −
              </button>
              <input
                type="number"
                inputMode="numeric"
                min="0"
                max="999"
                step="1"
                value={selectedNode.pin_number ?? ""}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) =>
                  updatePinNumber(selectedNode.id, event.target.value)
                }
                aria-label="Pin number"
              />
              <button
                type="button"
                aria-label="Increase pin number"
                disabled={(selectedNode.pin_number ?? 0) >= 999}
                onClick={() => adjustPinNumber(selectedNode, 1)}
              >
                +
              </button>
            </span>
            <span className="seabling-number-help">
              Numbers can repeat across locations.
            </span>
          </label>

          <label className="grid gap-1.5 text-xs font-semibold text-stone-600">
            About this location
            <textarea
              className="min-h-28 w-full resize-y rounded-xl border border-stone-200 bg-white px-3 py-3 text-base font-normal leading-relaxed text-[#263d35] outline-none transition placeholder:text-stone-400 focus:border-emerald-700 focus:ring-4 focus:ring-emerald-800/10"
              rows={4}
              maxLength={1000}
              placeholder="Share what visitors can find or do here…"
              value={selectedNode.description ?? ""}
              onChange={(event) =>
                updateDescription(selectedNode.id, event.target.value)
              }
            />
            <span className="text-right font-normal text-stone-400">
              {(selectedNode.description ?? "").length}/1000
            </span>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid min-w-0 gap-1.5 text-xs font-semibold text-stone-600">
              Feed category
              <input
                className="min-h-12 w-full rounded-xl border border-stone-200 bg-white px-3 text-base font-medium text-[#263d35] outline-none transition focus:border-emerald-700 focus:ring-4 focus:ring-emerald-800/10"
                type="text"
                maxLength={40}
                placeholder="Food, Workshop, Live Stage…"
                value={selectedNode.category ?? ""}
                onChange={(event) =>
                  updateFeedDetails(selectedNode.id, {
                    category: event.target.value,
                  })
                }
              />
            </label>
            <label className="grid min-w-0 gap-1.5 text-xs font-semibold text-stone-600">
              Location subtitle
              <input
                className="min-h-12 w-full rounded-xl border border-stone-200 bg-white px-3 text-base font-medium text-[#263d35] outline-none transition focus:border-emerald-700 focus:ring-4 focus:ring-emerald-800/10"
                type="text"
                maxLength={80}
                placeholder="North lawn · beside the main stage"
                value={selectedNode.location ?? ""}
                onChange={(event) =>
                  updateFeedDetails(selectedNode.id, {
                    location: event.target.value,
                  })
                }
              />
            </label>
          </div>

          <section className="grid gap-3" aria-labelledby="editor-agenda-title">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2
                  id="editor-agenda-title"
                  className="text-sm font-bold text-[#263d35]"
                >
                  Agenda & performances
                </h2>
                <p className="mt-1 text-xs font-normal text-stone-500">
                  Optional schedule shown in the visitor card.
                </p>
              </div>
              <button
                className="min-h-10 shrink-0 rounded-lg border border-emerald-800/20 bg-emerald-50 px-3 text-xs font-semibold text-emerald-900 transition hover:bg-emerald-100"
                type="button"
                onClick={() =>
                  updateFeedDetails(selectedNode.id, {
                    agenda: [
                      ...(selectedNode.agenda ?? []),
                      {
                        time: "",
                        title: "",
                        performer: "",
                        status: "upcoming",
                      },
                    ],
                  })
                }
              >
                + Add event
              </button>
            </div>
            {(selectedNode.agenda ?? []).map((item, index) => (
              <div
                className="grid min-w-0 gap-3 rounded-xl border border-stone-200 bg-white p-3"
                key={`${selectedNode.id}-agenda-${index}`}
              >
                <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                  <label className="grid min-w-0 gap-1 text-xs font-semibold text-stone-600">
                    Time
                    <input
                      className="min-h-11 w-full min-w-0 rounded-lg border border-stone-200 px-2.5 text-sm font-medium text-[#263d35] outline-none focus:border-emerald-700 focus:ring-4 focus:ring-emerald-800/10"
                      type="text"
                      maxLength={40}
                      placeholder="17:00 - 18:00"
                      value={item.time}
                      onChange={(event) =>
                        updateAgendaItem(selectedNode.id, index, {
                          time: event.target.value,
                        })
                      }
                    />
                  </label>
                  <button
                    className="min-h-11 rounded-lg px-3 text-xs font-semibold text-red-700 transition hover:bg-red-50 sm:min-h-10"
                    type="button"
                    onClick={() =>
                      updateFeedDetails(selectedNode.id, {
                        agenda: (selectedNode.agenda ?? []).filter(
                          (_, itemIndex) => itemIndex !== index,
                        ),
                      })
                    }
                  >
                    Remove event
                  </button>
                </div>
                <label className="grid min-w-0 gap-1 text-xs font-semibold text-stone-600">
                  Event title
                  <input
                    className="min-h-11 w-full rounded-lg border border-stone-200 px-2.5 text-sm font-medium text-[#263d35] outline-none focus:border-emerald-700 focus:ring-4 focus:ring-emerald-800/10"
                    type="text"
                    maxLength={100}
                    placeholder="Performance or activity"
                    value={item.title}
                    onChange={(event) =>
                      updateAgendaItem(selectedNode.id, index, {
                        title: event.target.value,
                      })
                    }
                  />
                </label>
                <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                  <label className="grid min-w-0 gap-1 text-xs font-semibold text-stone-600">
                    Performer / host
                    <input
                      className="min-h-11 w-full min-w-0 rounded-lg border border-stone-200 px-2.5 text-sm font-medium text-[#263d35] outline-none focus:border-emerald-700 focus:ring-4 focus:ring-emerald-800/10"
                      type="text"
                      maxLength={100}
                      placeholder="Artist or speaker"
                      value={item.performer ?? ""}
                      onChange={(event) =>
                        updateAgendaItem(selectedNode.id, index, {
                          performer: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label className="grid min-w-0 gap-1 text-xs font-semibold text-stone-600">
                    Status
                    <select
                      className="min-h-11 w-full min-w-0 rounded-lg border border-stone-200 bg-white px-2.5 text-sm font-medium text-[#263d35] outline-none focus:border-emerald-700 focus:ring-4 focus:ring-emerald-800/10"
                      value={item.status ?? "upcoming"}
                      onChange={(event) => {
                        const status = event.target.value;
                        if (
                          status === "upcoming" ||
                          status === "live" ||
                          status === "ended"
                        ) {
                          updateAgendaItem(selectedNode.id, index, { status });
                        }
                      }}
                    >
                      <option value="upcoming">Upcoming</option>
                      <option value="live">Live now</option>
                      <option value="ended">Ended</option>
                    </select>
                  </label>
                </div>
              </div>
            ))}
          </section>

          <div className="grid gap-2">
            <p className="text-xs font-semibold text-stone-600">
              Location photo
            </p>
            {selectedNode.image_url ? (
              <div className="overflow-hidden rounded-xl border border-stone-200 bg-white">
                <Image
                  src={selectedNode.image_url}
                  alt={`Preview of ${selectedNode.label}`}
                  width={1200}
                  height={800}
                  unoptimized
                  className="max-h-44 w-full object-cover"
                />
                <button
                  className="min-h-11 w-full border-t border-stone-100 px-3 text-left text-sm font-medium text-red-700 transition hover:bg-red-50 disabled:opacity-50"
                  disabled={saving || uploadingImage}
                  onClick={() => removeSelectedImage(selectedNode.id)}
                  type="button"
                >
                  Remove photo
                </button>
              </div>
            ) : (
              <label className="grid min-h-24 cursor-pointer place-items-center rounded-xl border border-dashed border-stone-300 bg-white px-4 py-4 text-center transition hover:border-emerald-700 hover:bg-emerald-50/50">
                <span className="text-sm font-semibold text-emerald-900">
                  {uploadingImage ? "Uploading photo…" : "＋ Add a photo"}
                </span>
                <span className="mt-1 text-xs text-stone-500">
                  JPG, PNG, or WebP · up to 5 MB
                </span>
                <input
                  className="sr-only"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={saving || uploadingImage}
                  onChange={(event) =>
                    void handleImageUpload(event, selectedNode.id)
                  }
                />
              </label>
            )}
          </div>

          <div>
            <p className="mb-2 text-xs font-semibold text-stone-600">
              Pin position
            </p>
            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  ["X position (%)", "x_percent"],
                  ["Y position (%)", "y_percent"],
                ] as const
              ).map(([label, coordinate]) => (
                <label
                  className="grid gap-1.5 text-xs text-stone-600"
                  key={coordinate}
                >
                  {label}
                  <input
                    className="min-h-12 w-full rounded-xl border border-stone-200 bg-white px-3 text-base text-[#263d35] outline-none transition focus:border-emerald-700 focus:ring-4 focus:ring-emerald-800/10"
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    value={selectedNode[coordinate]}
                    onChange={(event) =>
                      updateCoordinate(
                        selectedNode.id,
                        coordinate,
                        event.target.value,
                      )
                    }
                  />
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-stone-500">
              Drag the pin on the map or enter a position from 0 to 100.
            </p>
          </div>

          <button
            className="min-h-11 justify-self-start rounded-xl px-3 text-sm font-medium text-red-700 transition hover:bg-red-50 disabled:opacity-50"
            disabled={saving}
            onClick={() => void deleteSelectedPin()}
            type="button"
          >
            Delete this pin
          </button>
        </section>
      ) : null}

      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p
          className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"
          role="status"
        >
          {message}
        </p>
      )}
        </div>
      </div>

      <button
        className="min-h-12 shrink-0 rounded-xl bg-emerald-800 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-950/10 transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
        disabled={saving || loading || uploadingImage || dirtyNodeCount === 0}
        onClick={() => void savePositions()}
        type="button"
      >
        {saving
          ? "Saving…"
          : `Save changes${dirtyNodeCount ? ` (${dirtyNodeCount})` : ""}`}
      </button>
    </div>
  ) : null;

  return (
    <main className="seabling-theme seabling-theme--editor relative h-dvh w-full overflow-hidden bg-[#e7ece5] text-[#263d35]">
      <div
        ref={viewportRef}
        className="absolute inset-x-0 top-0 grid place-items-center overflow-hidden [bottom:calc(5.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:right-80"
        style={{
          touchAction: "none",
          userSelect: "none",
          overscrollBehavior: "none",
        }}
        {...viewportProps}
      >
        <div
          ref={cameraLayerRef}
          data-map-base-width={canvasStyle.width}
          data-map-base-height={canvasStyle.height}
          className="absolute"
          style={{
            width: canvasStyle.width,
            height: canvasStyle.height,
            top: "50%",
            left: "50%",
            translate: "-50% -50%",
            transformOrigin: "center center",
            willChange: "transform",
            contain: "strict",
          }}
          role="group"
          aria-label="SEABLING venue map. Drag pins to adjust their positions."
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          <MapArtwork
            canvasRef={canvasRef}
            imageRef={mapImageRef}
            onImageLoad={onMapImageLoad}
            onError={setError}
            className="absolute inset-0 h-full w-full"
          />
          {nodes.map((node, index) => (
            <button
              key={node.id}
              type="button"
              data-map-pin
              data-map-pin-editor
              data-map-x-percent={node.x_percent}
              data-map-y-percent={node.y_percent}
              onClick={() => setSelectedNodeId(node.id)}
              onPointerDown={(event) => handlePointerDown(event, node.id)}
              className={`absolute z-10 touch-none ${
                selectedNodeId === node.id ? "z-20" : ""
              }`}
              style={{
                left: `${node.x_percent}%`,
                top: `${node.y_percent}%`,
              }}
              aria-label={`Drag to move ${node.label}`}
              aria-pressed={selectedNodeId === node.id}
            >
              <span className="map-node-pin__content" data-map-pin-content>
                <span
                  className="map-node-pin__marker relative block h-12 w-10"
                  aria-hidden="true"
                >
                  <span className="map-node-pin__shadow" />
                  <span className="map-node-pin__body">
                    <svg viewBox="0 0 40 48" focusable="false">
                      <path d="M20 46.5C16.2 40.7 2.5 27.1 2.5 17.5a17.5 17.5 0 1 1 35 0c0 9.6-13.7 23.2-17.5 29Z" />
                    </svg>
                    <svg
                      className="map-node-pin__flower"
                      viewBox="0 0 16 16"
                      focusable="false"
                    >
                      <circle cx="8" cy="2.6" r="2.2" />
                      <circle cx="12.2" cy="5.7" r="2.2" />
                      <circle cx="10.6" cy="10.6" r="2.2" />
                      <circle cx="5.4" cy="10.6" r="2.2" />
                      <circle cx="3.8" cy="5.7" r="2.2" />
                      <circle
                        className="map-node-pin__flower-center"
                        cx="8"
                        cy="7"
                        r="2"
                      />
                    </svg>
                    <span className="map-node-pin__symbol">
                      <MapNodeIcon
                        name={node.icon}
                        className="map-node-pin__icon"
                      />
                      <span className="map-node-pin__number">
                        {node.pin_number ?? index + 1}
                      </span>
                    </span>
                  </span>
                </span>
                <span
                  className={`map-node-pin__label ${
                    node.x_percent > 55 ? "map-node-pin__label--left" : ""
                  }`}
                >
                  {node.label}
                </span>
              </span>
            </button>
          ))}
        </div>
        {isUnlocked && (
          <>
            <button
              className="absolute bottom-[max(5.5rem,calc(4.5rem+env(safe-area-inset-bottom)))] right-[max(23px,env(safe-area-inset-right))] z-10 flex min-h-12 items-center gap-2 rounded-full border border-emerald-700/30 bg-emerald-800 px-4 text-sm font-semibold text-white shadow-lg shadow-emerald-950/20 transition hover:bg-emerald-700 disabled:opacity-50 md:bottom-[max(1.5rem,env(safe-area-inset-bottom))]"
              disabled={saving || loading}
              onClick={() => void addPin()}
              type="button"
              aria-label="Add new pin"
            >
              <svg viewBox="0 0 20 20" className="size-4 fill-none stroke-current stroke-2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 4v12M4 10h12" />
              </svg>
              Add pin
            </button>
          </>
        )}
      </div>

      {cropSource && selectedNode && (
        <div className="fixed inset-0 z-[60] grid place-items-center overflow-y-auto bg-[#17261f]/75 p-3 backdrop-blur-sm sm:p-6">
          <section
            className="seabling-card grid w-full max-w-xl gap-4 rounded-3xl bg-[#fffefa] p-4 shadow-2xl sm:gap-5 sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-labelledby="crop-photo-title"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[10px] font-bold tracking-[0.18em] text-emerald-800">
                  LOCATION PHOTO
                </p>
                <h2
                  id="crop-photo-title"
                  className="mt-1 text-xl font-semibold text-[#263d35]"
                >
                  Crop image
                </h2>
                <p className="mt-1 text-sm text-stone-500">
                  For {selectedNode.label}
                </p>
              </div>
              <button
                className="grid size-11 shrink-0 place-items-center rounded-full bg-stone-100 text-xl text-stone-600 transition hover:bg-stone-200 disabled:opacity-50"
                disabled={uploadingImage}
                onClick={() => setCropSource(null)}
                type="button"
                aria-label="Cancel image crop"
              >
                ×
              </button>
            </div>

            <div
              ref={cropViewportRef}
              className="relative aspect-[3/2] w-full touch-none select-none overflow-hidden rounded-2xl bg-stone-200"
              onPointerDown={handleCropPointerDown}
              onPointerMove={handleCropPointerMove}
              onPointerUp={handleCropPointerUp}
              onPointerCancel={handleCropPointerUp}
            >
              {cropImage ? (
                <Image
                  src={cropSource.url}
                  alt="Image crop preview"
                  width={cropImage.naturalWidth}
                  height={cropImage.naturalHeight}
                  unoptimized
                  draggable={false}
                  className="pointer-events-none absolute left-1/2 top-1/2 max-w-none select-none"
                  style={{
                    width: cropPreviewScale
                      ? `${cropImage.naturalWidth * cropPreviewScale}px`
                      : "100%",
                    height: cropPreviewScale
                      ? `${cropImage.naturalHeight * cropPreviewScale}px`
                      : "100%",
                    transform: `translate3d(calc(-50% + ${cropOffset.x}px), calc(-50% + ${cropOffset.y}px), 0)`,
                  }}
                />
              ) : (
                <span className="absolute inset-0 grid place-items-center text-sm text-stone-500">
                  Preparing image…
                </span>
              )}
              <div className="pointer-events-none absolute inset-0 border border-white/70 shadow-[inset_0_0_0_1px_rgba(38,61,53,0.12)]" />
              <span className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/55 px-3 py-1.5 text-xs font-medium text-white">
                Drag to reposition
              </span>
            </div>

            <label className="grid gap-2 text-sm font-medium text-stone-600">
              Zoom
              <input
                className="h-11 w-full accent-emerald-800"
                type="range"
                min="1"
                max="3"
                step="0.01"
                value={cropZoom}
                disabled={!cropImage || uploadingImage}
                onChange={(event) =>
                  updateCropZoom(Number(event.target.value))
                }
                aria-label="Zoom crop"
              />
            </label>

            {error && (
              <p className="text-sm text-red-700" role="alert">
                {error}
              </p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <button
                className="min-h-12 rounded-xl border border-stone-300 bg-white px-4 text-sm font-semibold text-stone-700 transition hover:bg-stone-50 disabled:opacity-50"
                disabled={uploadingImage}
                onClick={() => setCropSource(null)}
                type="button"
              >
                Cancel
              </button>
              <button
                className="min-h-12 rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white shadow transition hover:bg-emerald-700 disabled:cursor-wait disabled:opacity-60"
                disabled={!cropImage || uploadingImage}
                onClick={() => void uploadCroppedImage(cropSource.nodeId)}
                type="button"
              >
                {uploadingImage ? "Uploading…" : "Use this crop"}
              </button>
            </div>
          </section>
        </div>
      )}

      <header className="seabling-brand absolute left-3 top-3 z-20 flex items-center gap-4 rounded-lg bg-white/95 px-4 py-3 shadow md:left-5 md:top-5">
        <div>
          <p className="seabling-brand__name text-sm font-bold tracking-[0.16em]">SEABLING</p>
          <p className="seabling-brand__subtitle mt-1 text-xs text-stone-600">ADMIN MAP EDITOR</p>
        </div>
        {isUnlocked && (
          <button
            className="seabling-signout rounded border border-stone-300 px-3 py-1.5 text-sm"
            onClick={handleSignOut}
            type="button"
          >
            Sign out
          </button>
        )}
      </header>

      {isUnlocked && editorPanelExpanded && (
        <button
          className="absolute inset-0 z-[25] bg-transparent md:hidden"
          type="button"
          aria-label="Collapse editor panel"
          onClick={() => setEditorPanelExpanded(false)}
        />
      )}

      {isUnlocked && (
        <aside
          className={`seabling-editor-sheet absolute inset-x-0 bottom-0 z-30 flex ${
            editorPanelExpanded
              ? "h-[min(72dvh,48rem)]"
              : "h-[calc(5.5rem+env(safe-area-inset-bottom))]"
          } flex-col overflow-hidden touch-pan-y rounded-t-3xl border-t border-white/80 bg-white px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2 shadow-[0_-8px_36px_rgba(38,61,53,0.18)] sm:px-5 md:inset-y-0 md:left-auto md:right-0 md:h-full md:max-h-none md:w-80 md:rounded-none md:border-l md:border-t-0 md:px-5 md:pb-5 md:pt-5 md:shadow-xl`}
          style={{ touchAction: "pan-y", overscrollBehaviorY: "contain" }}
        >
          <div
            className="mb-1 flex shrink-0 justify-center md:hidden"
          >
            <button
              className="seabling-editor-toggle flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-2 text-left active:bg-stone-50"
              type="button"
              aria-expanded={editorPanelExpanded}
              onClick={() => setEditorPanelExpanded((expanded) => !expanded)}
            >
              <span className="flex min-w-0 items-center gap-3">
                <span
                  className="h-1.5 w-9 shrink-0 rounded-full bg-stone-300"
                  aria-hidden="true"
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-[#263d35]">
                    {editorPanelExpanded
                      ? "Map editor"
                      : selectedNode?.label ?? "Map editor"}
                  </span>
                  {!editorPanelExpanded && (
                    <span className="block truncate text-[11px] text-stone-500">
                      Tap a pin to select · Edit details
                    </span>
                  )}
                </span>
              </span>
              <span className="shrink-0 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900">
                {editorPanelExpanded ? "Hide" : "Edit"}
              </span>
            </button>
          </div>
          <div
            className={`${editorPanelExpanded ? "flex" : "hidden"} min-h-0 flex-1 flex-col md:flex`}
          >
            {adminPanel}
          </div>
        </aside>
      )}

      {!sessionReady ? (
        <div className="absolute inset-0 z-40 grid place-items-center bg-stone-950/45 p-4 backdrop-blur-sm">
          <p className="rounded-xl bg-white px-6 py-4 shadow-xl" role="status">
            Loading editor…
          </p>
        </div>
      ) : !isUnlocked ? (
        <div className="absolute inset-0 z-40 grid place-items-center bg-stone-950/45 p-4 backdrop-blur-sm">
          <form
            className="seabling-card grid w-full max-w-sm gap-4 rounded-2xl bg-white p-6 shadow-2xl"
            onSubmit={handleLogin}
          >
            <h1 className="text-xl font-semibold">SEABLING Admin</h1>
            <input
              autoComplete="username"
              autoFocus
              className="rounded border border-stone-300 px-3 py-3"
              type="text"
              placeholder="Username / Email"
              value={usernameInput}
              onChange={(event) => setUsernameInput(event.target.value)}
              aria-label="Username or email"
              required
            />
            <input
              autoComplete="current-password"
              className="rounded border border-stone-300 px-3 py-3"
              type="password"
              placeholder="Password"
              value={passwordInput}
              onChange={(event) => setPasswordInput(event.target.value)}
              aria-label="Password"
              required
            />
            {authError && (
              <p className="text-sm text-red-700" role="alert">
                {authError}
              </p>
            )}
            <button
              className="seabling-primary-button rounded bg-emerald-800 px-4 py-3 font-semibold text-white"
              type="submit"
            >
              Sign in
            </button>
            <p className="text-xs leading-relaxed text-stone-500">
              Enter the admin username and password registered for this event.
            </p>
          </form>
        </div>
      ) : null}
    </main>
  );
}
