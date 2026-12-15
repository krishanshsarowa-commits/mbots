const overlayStack: string[] = [];

export function registerOverlayLayer(layerId: string): () => void {
  overlayStack.push(layerId);
  return () => {
    const idx = overlayStack.lastIndexOf(layerId);
    if (idx !== -1) overlayStack.splice(idx, 1);
  };
}

export function isTopOverlayLayer(layerId: string): boolean {
  return overlayStack[overlayStack.length - 1] === layerId;
}
