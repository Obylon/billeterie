"use client";

import { Component, type ReactNode } from "react";

/** Sans WebGL, la page reste utilisable : seule la scène disparaît. */
export class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
