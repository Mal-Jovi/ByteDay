import { SyncUpgrade } from "./SyncUpgrade";
import { getVersion } from "@tauri-apps/api/app";
import { version as previewVersion } from "../package.json";
import { createRoot } from "react-dom/client";
import { Fragment, useState, useEffect } from "react";
import {
  SquaresFour,
  Target,
  GridNine,
  CheckSquare,
  BookOpen,
  ChartBar,
  ChartLine,
  GearSix,
  Moon,
  Sun,
  X,
} from "./icons";
import { Context, usePlanner, native } from "./store";
import { SyncStatusButton } from "./SyncStatusButton";
import { CalendarPill } from "./CalendarPill";
import { useDockIcon } from "./DockIcon";
import { DesktopFrame } from "./DesktopFrame";
import { useTheme } from "./useTheme";
import { UpdateProvider, UpdateNotice } from "./Updates";
import { Brand, Welcome, Settings } from "./Workspace";
import { Today, Goals, Plan, Journal, Route, Go } from "./Planner";
import { Chart } from "./Chart";
import { Progress } from "./Progress";
import { Stats } from "./Stats";
import { Editor } from "./Editor";
import "@fontsource-variable/dm-sans";
import "./style.css";
import "./stats.css";
const pages = {
  Today: SquaresFour,
  "Daily Plan": CheckSquare,
  Journal: BookOpen,
  Goals: Target,
  "Goal Grid": GridNine,
  Progress: ChartBar,
  Stats: ChartLine,
  Settings: GearSix,
};
function App() {
  const planner = usePlanner();
  const { data, editing, error, report, issues, loaded, notice } = planner;
  const [version, setVersion] = useState(native ? "" : previewVersion);
  useEffect(() => {
    if (native)
      getVersion()
        .then(setVersion)
        .catch(() => {});
  }, []);
  const [page, show] = useState<Route>("Today");
  const [goal, select] = useState("");
  const [statsRoutines, selectRoutines] = useState<string[]>([]);
  const goalKey = planner.draftKey + ":selected-goal";
  useEffect(() => {
    if (loaded) select(localStorage.getItem(goalKey) || "");
  }, [loaded, goalKey]);
  const { appearance, dark, choose, palette, choosePalette } = useTheme();
  const dockIcon = useDockIcon(palette, dark, report);
  const theme = () => choose(dark ? "light" : "dark");
  const go: Go = (route, id) => {
    show(route);
    if (route === "Stats" && id) selectRoutines([id]);
    if (route === "Goal Grid" && id) {
      select(id);
      localStorage.setItem(goalKey, id);
    }
  };
  return (
    <UpdateProvider enabled={native && loaded && !data.development}>
      <Context.Provider value={planner}>
        {!loaded ? (
          <div className="loading">
            <Brand />
            Opening your planner…
          </div>
        ) : !data.ready ? (
          <>
            <Welcome palette={palette} />
            <button
              className="switch"
              aria-label="Switch theme"
              onClick={theme}
            >
              {dark ? <Sun /> : <Moon />}
            </button>
          </>
        ) : (
          <main className="shell">
            <aside>
              <Brand />
              <nav>
                {(Object.keys(pages) as Route[]).map((route) => {
                  const Icon = pages[route];
                  return (
                    <Fragment key={route}>
                      {route === "Settings" && <UpdateNotice />}
                      <button
                        aria-current={page === route ? "page" : undefined}
                        onClick={() => go(route)}
                      >
                        <Icon weight={page === route ? "duotone" : "regular"} />
                        {route}
                      </button>
                    </Fragment>
                  );
                })}
              </nav>
              <footer>
                <SyncStatusButton
                  data={data}
                  preview={!native}
                  conflicts={issues.length}
                  version={version}
                  onClick={() => go("Settings")}
                />
                <button aria-label="Switch theme" onClick={theme}>
                  {dark ? <Sun /> : <Moon />}
                </button>
              </footer>
            </aside>
            <div className="page-surface" data-page={page}>
              <div className="scroll" key={page}>
                <section className="page">
                  {page === "Today" ? (
                    <Today go={go} goal={goal} palette={palette} />
                  ) : page === "Goals" ? (
                    <Goals go={go} goal={goal} />
                  ) : page === "Goal Grid" ? (
                    <Chart go={go} goal={goal} />
                  ) : page === "Daily Plan" ? (
                    <Plan />
                  ) : page === "Progress" ? (
                    <Progress go={go} />
                  ) : page === "Stats" ? (
                    <Stats
                      go={go}
                      selected={statsRoutines}
                      onSelect={selectRoutines}
                    />
                  ) : page === "Journal" ? (
                    <Journal />
                  ) : (
                    <Settings
                      dockIcon={dockIcon}
                      appearance={appearance}
                      choose={choose}
                      palette={palette}
                      choosePalette={choosePalette}
                    />
                  )}
                </section>
              </div>
              <CalendarPill today={planner.today} />
            </div>
            <SyncUpgrade />
            {editing && <Editor row={editing} />}
          </main>
        )}
        {native && <DesktopFrame report={report} />}
        {(error || notice) && (
          <button className="toast" onClick={() => report("")}>
            <span role={error ? "alert" : "status"}>{error || notice}</span>
            <X />
          </button>
        )}
      </Context.Provider>
    </UpdateProvider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
