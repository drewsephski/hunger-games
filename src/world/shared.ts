import * as THREE from 'three';
/** Smoothed on-screen positions, written by the renderer and read by labels, camera and picking. */
export const vis = new Map<string, THREE.Vector3>();
export const bubbles = new Map<string, { text: string; until: number; from: number }>();
export const labelEls = new Map<string, HTMLElement>();
export const placeEls = new Map<string, HTMLElement>();
