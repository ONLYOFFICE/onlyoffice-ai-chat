import { Component, type ErrorInfo, type ReactNode } from "react";
import logger from "../../../shared/logger";

type ToolRendererBoundaryProps = {
  /** The tool whose host renderer this guards, for the log line. */
  toolName: string;
  /** What the widget would have drawn without the host's renderer. */
  fallback: ReactNode;
  children: ReactNode;
};

/**
 * Keeps a host's tool renderer ({@link WidgetConfig.toolResultRenderers})
 * from taking the reply down: a throw is logged and the widget's own
 * drawing of the result is shown instead.
 */
export class ToolRendererBoundary extends Component<
  ToolRendererBoundaryProps,
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(err: Error, info: ErrorInfo) {
    logger.error(
      `WidgetConfig.toolResultRenderers["${this.props.toolName}"] failed:`,
      err,
      info.componentStack
    );
  }

  render() {
    if (this.state.failed) return this.props.fallback;
    return this.props.children;
  }
}
