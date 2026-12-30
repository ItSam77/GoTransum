"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Share, WifiOff, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

interface PwaContextValue {
  isStandalone: boolean;
  canPromptInstall: boolean;
  isIosInstallable: boolean;
  isOnline: boolean;
  installDismissed: boolean;
  promptInstall: () => Promise<boolean>;
  openIosGuide: () => void;
  dismissInstall: () => void;
}

const DEFAULT_VALUE: PwaContextValue = {
  isStandalone: false,
  canPromptInstall: false,
  isIosInstallable: false,
  isOnline: true,
  installDismissed: false,
  promptInstall: async () => false,
  openIosGuide: () => {},
  dismissInstall: () => {},
};

const PwaContext = createContext<PwaContextValue>(DEFAULT_VALUE);

export function usePwa(): PwaContextValue {
  return useContext(PwaContext);
}

const DISMISS_KEY = "gotransum_pwa_dismissed_v1";

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isIosInstallable, setIsIosInstallable] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [iosGuideOpen, setIosGuideOpen] = useState(false);
  const [installDismissed, setInstallDismissed] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      if (process.env.NODE_ENV === "production") {
        navigator.serviceWorker
          .register("/sw.js", { scope: "/" })
          .catch(() => {
          });
      } else {
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .catch(() => {
          });
        if ("caches" in window) {
          caches
            .keys()
            .then((keys) =>
              Promise.all(
                keys
                  .filter((key) => key.startsWith("gotransum-"))
                  .map((key) => caches.delete(key))
              )
            )
            .catch(() => {
            });
        }
      }
    }

    try {
      if (sessionStorage.getItem(DISMISS_KEY) === "1") {
        setInstallDismissed(true);
      }
    } catch {
    }

    const standaloneMedia = window.matchMedia("(display-mode: standalone)");
    const navStandalone = Boolean(
      (window.navigator as Navigator & { standalone?: boolean }).standalone
    );
    const updateStandalone = () => {
      setIsStandalone(standaloneMedia.matches || navStandalone);
    };
    updateStandalone();
    standaloneMedia.addEventListener?.("change", updateStandalone);

    const ua = window.navigator.userAgent || "";
    const isIos = /iPhone|iPad|iPod/i.test(ua);
    const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
    setIsIosInstallable(isIos && isSafari && !(standaloneMedia.matches || navStandalone));

    const syncOnline = () => setIsOnline(navigator.onLine);
    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
      setIsIosInstallable(false);
      setIosGuideOpen(false);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onAppInstalled);

    return () => {
      standaloneMedia.removeEventListener?.("change", updateStandalone);
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  const promptInstall = useCallback(async () => {
    if (!deferredPrompt) return false;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      if (choice.outcome === "accepted") {
        setIsStandalone(true);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, [deferredPrompt]);

  const openIosGuide = useCallback(() => {
    setIosGuideOpen(true);
  }, []);

  const dismissInstall = useCallback(() => {
    setInstallDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
    }
  }, []);

  return (
    <PwaContext.Provider
      value={{
        isStandalone,
        canPromptInstall: Boolean(deferredPrompt),
        isIosInstallable,
        isOnline,
        installDismissed,
        promptInstall,
        openIosGuide,
        dismissInstall,
      }}
    >
      {!isOnline && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-2 left-1/2 -translate-x-1/2 z-[60] max-w-[calc(100vw-1.5rem)] px-3 py-1.5 rounded-full bg-amber-100/95 backdrop-blur-sm border border-amber-400 text-amber-950 text-xs font-bold shadow-md flex items-center gap-1.5 pointer-events-none"
        >
          <WifiOff className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
          <span className="truncate">
            Mode Offline — rute tersimpan &amp; panduan tarif tetap bisa dibuka
          </span>
        </div>
      )}

      {children}

      {iosGuideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Cara pasang GoTransum di iPhone"
          className="fixed inset-0 z-[70] bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-4"
          onClick={() => setIosGuideOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white border border-[#dce6f2] shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-0.5">
                <h2 className="font-display text-base font-bold text-[#111c33]">
                  Pasang GoTransum di iPhone
                </h2>
                <p className="text-xs text-[#42546e]">
                  Akses lebih cepat dari layar utama seperti aplikasi.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIosGuideOpen(false)}
                aria-label="Tutup panduan"
                className="p-1.5 rounded-lg bg-[#eef5fb] text-[#42546e] hover:text-[#111c33] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <ol className="space-y-2.5 text-xs text-[#111c33] leading-relaxed">
              <li className="flex items-start gap-2.5 rounded-xl bg-[#f6f9fc] border border-[#dce6f2] p-3">
                <span className="w-5 h-5 rounded-full bg-[#0369a1] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <span>
                  Ketuk ikon{" "}
                  <span className="inline-flex items-center gap-0.5 font-bold text-[#0369a1]">
                    <Share className="w-3.5 h-3.5" aria-hidden="true" />
                    Bagikan
                  </span>{" "}
                  di bilah bawah Safari.
                </span>
              </li>
              <li className="flex items-start gap-2.5 rounded-xl bg-[#f6f9fc] border border-[#dce6f2] p-3">
                <span className="w-5 h-5 rounded-full bg-[#0369a1] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <span>
                  Gulir menu lalu pilih <strong>Tambah ke Layar Utama</strong> (Add to Home Screen)
                  dan ketuk <strong>Tambah</strong>.
                </span>
              </li>
            </ol>

            <button
              type="button"
              onClick={() => setIosGuideOpen(false)}
              className="w-full py-2.5 rounded-xl bg-[#0369a1] hover:bg-[#075985] text-white text-xs font-bold transition-colors cursor-pointer"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </PwaContext.Provider>
  );
}
