import React, { useEffect, useState } from "react";
import { LandingHandoff } from "./components/LandingHandoff";
import { LayoutSwitcher } from "./components/LayoutSwitcher";
import { LeftRail } from "./components/LeftRail";
import { MapCanvas } from "./components/MapCanvas";
import { MapControls } from "./components/MapControls";
import { SearchBar } from "./components/SearchBar";
import { SelectionStudioModal } from "./components/SelectionStudioModal";
import { SelectionToolbar } from "./components/SelectionToolbar";
import { SideDrawer } from "./components/SideDrawer";
import { ToolDock } from "./components/ToolDock";
import { TutorialsModal } from "./components/TutorialsModal";
import { FloatingWindow } from "./components/workbench/FloatingWindow";
import { GridWorkspace } from "./components/workbench/GridWorkspace";
import { MinimizedTray } from "./components/workbench/MinimizedTray";
import { MobileModuleBar } from "./components/workbench/MobileModuleBar";
import { WorkspaceProvider, useWorkspace } from "./state/useWorkspaceStore";

function useIsMobile(breakpoint = 768): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= breakpoint : false,
  );
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint}px)`);
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [breakpoint]);
  return isMobile;
}

const WorkspaceShell: React.FC = () => {
  const { layoutMode, windows, toastMessage, activeDrawer } = useWorkspace();
  const isMobile = useIsMobile(768);
  const visibleFloating = windows.filter((w) => !w.minimized);
  const hasMaximizedFloating = visibleFloating.some((w) => w.maximized);

  return (
    <div
      className={`app-shell layout-${layoutMode} ${activeDrawer ? "has-drawer" : ""} ${
        windows.some((w) => !w.historyOnly) ? "has-open-windows" : ""
      }`}
    >
      <LeftRail />

      <main className="main-workspace">
        <div className={`map-stage ${hasMaximizedFloating ? "has-maximized" : ""}`}>
          <MapCanvas />
          <SearchBar />
          <SelectionToolbar />
          <LayoutSwitcher />
          <MapControls />
          <ToolDock />

          {!isMobile && layoutMode === "free" && (
            <>
              <div className={`floating-layer ${hasMaximizedFloating ? "has-maximized" : ""}`}>
                {visibleFloating.map((win) => (
                  <FloatingWindow key={win.id} win={win} />
                ))}
              </div>
              <MinimizedTray />
            </>
          )}

          {isMobile && <MobileModuleBar />}
        </div>

        {!isMobile && layoutMode === "grid" && <GridWorkspace />}
      </main>

      <SideDrawer />

      <LandingHandoff />

      <SelectionStudioModal />

      <TutorialsModal />

      {toastMessage && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toastMessage}
        </div>
      )}
    </div>
  );
};

export const App: React.FC = () => (
  <WorkspaceProvider>
    <WorkspaceShell />
  </WorkspaceProvider>
);

export default App;
