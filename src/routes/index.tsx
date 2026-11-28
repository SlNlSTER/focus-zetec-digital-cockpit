import { createFileRoute } from "@tanstack/react-router";
import { InstrumentCluster } from "@/components/cluster/InstrumentCluster";
import { TelemetryProvider } from "@/telemetry/provider";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Focus Mk3.5 1.0 EcoBoost — Digital Instrument Cluster" },
      {
        name: "description",
        content:
          "Offline 1920x720 automotive digital instrument cluster prototype inspired by the 2017 Ford Focus Mk3.5 Zetec 1.0 EcoBoost.",
      },
      { property: "og:title", content: "Focus Mk3.5 1.0 EcoBoost — Digital Instrument Cluster" },
      {
        property: "og:description",
        content:
          "Offline 1920x720 automotive digital instrument cluster prototype inspired by the 2017 Ford Focus Mk3.5 Zetec 1.0 EcoBoost.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <TelemetryProvider>
      <InstrumentCluster />
    </TelemetryProvider>
  );
}
