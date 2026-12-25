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
  GearSix,
  Moon,
  Sun,
  CloudCheck,
  ArrowsClockwise,
  HardDrives,
  WarningCircle,
  X,
} from "./icons";
import { Context, usePlanner, native } from "./store";
import { syncLabel } from "./syncStatus";
import { UpdateProvider, UpdateNotice } from "./Updates";
import { Brand, Welcome, Settings } from "./Workspace";
import { Overview, Goals, Plan, Journal, Route, Go } from "./Planner";
import { Chart } from "./Chart";
import { Progress } from "./Progress";
import { Editor } from "./Editor";
import "@fontsource-variable/dm-sans";
import "@fontsource/instrument-serif/latin.css";
import "./style.css";
const pages = {
  Overview: SquaresFour,
  Goals: Target,
  "Goal grid": GridNine,
  "Daily plan": CheckSquare,
  Journal: BookOpen,
  Progress: ChartBar,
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
  const [page, show] = useState<Route>("Overview");
  const [goal, select] = useState("");
  const [dark, set] = useState(
    localStorage["byteday:theme"]
      ? localStorage["byteday:theme"] === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const theme = () => {
    localStorage["byteday:theme"] = dark ? "light" : "dark";
    set(!dark);
  };
  const go: Go = (route, id) => {
    show(route);
    if (id) select(id);
  };
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);
  const status = native ? syncLabel(data) : "Browser preview";
  const Status =
    issues.length || data.error
      ? WarningCircle
      : !data.folder
        ? HardDrives
        : status === "Synced"
          ? CloudCheck
          : ArrowsClockwise;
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
            <Welcome dark={dark} />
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
                <button className="sync-status" onClick={() => go("Settings")}>
                  <Status />
                  <span>
                    <span>{status}</span>
                    {issues.length > 0 && (
                      <small>
                        {issues.length}{" "}
                        {issues.length === 1 ? "conflict" : "conflicts"}
                      </small>
                    )}
                    {version && (
                      <small className="app-version">v{version}</small>
                    )}
                  </span>
                </button>
                <button aria-label="Switch theme" onClick={theme}>
                  {dark ? <Sun /> : <Moon />}
                </button>
              </footer>
            </aside>
            <div className="scroll" key={page}>
              <section className="page">
                {page === "Overview" ? (
                  <Overview go={go} dark={dark} />
                ) : page === "Goals" ? (
                  <Goals go={go} />
                ) : page === "Goal grid" ? (
                  <Chart go={go} goal={goal} />
                ) : page === "Daily plan" ? (
                  <Plan />
                ) : page === "Progress" ? (
                  <Progress go={go} />
                ) : page === "Journal" ? (
                  <Journal />
                ) : (
                  <Settings theme={theme} />
                )}
              </section>
            </div>
            {editing && <Editor row={editing} />}
          </main>
        )}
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
