"use client";

import { createContext, useContext } from "react";

export type FrameMeta = { path: string; title: string; busy: boolean; hidden: boolean };
export type FrameApi = { setMeta: (meta: FrameMeta) => void; actionsEl: HTMLElement | null };

export const FrameContext = createContext<FrameApi | null>(null);
export const useFrame = () => useContext(FrameContext);