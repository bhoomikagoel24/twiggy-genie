import { ErrorBoundary } from "./components/ErrorBoundary";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
import "./theme.css";
import "./enhancements.css";

createRoot(document.getElementById("root")!).render(<ErrorBoundary><App /></ErrorBoundary>);
