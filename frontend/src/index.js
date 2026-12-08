/* eslint-disable */
import React from "react";
import ReactDOM from "react-dom/client";
import "@/index.css";
import "@/styles/theme-dark.css";
import "@/styles/notifications.css";
// Development mode (Koodh Support): loaded first so it can record from the start.
import "@/lib/devMode";
import App from "@/App";
import { startThemeClock } from "@/lib/theme";

startThemeClock();

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
