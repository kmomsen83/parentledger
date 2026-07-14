import React from "react";
import {
  AbsoluteFill,
  interpolate,
  Sequence,
  useCurrentFrame,
  useVideoConfig,
  Img,
  Audio,
} from "remotion";
import type { CompositionProps } from "@/lib/schemas";

function PhoneFrame({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        width: 520,
        height: 980,
        borderRadius: 48,
        border: "10px solid #1B2631",
        background: "#0b1220",
        overflow: "hidden",
        boxShadow: "0 30px 80px rgba(0,0,0,0.25)",
      }}
    >
      {children}
    </div>
  );
}

function CaptionOverlay({
  captions,
  styleName,
}: {
  captions: CompositionProps["captions"];
  styleName: string;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const ms = (frame / fps) * 1000;
  const active = captions.find((c) => ms >= c.startMs && ms < c.endMs);
  if (!active) return null;

  const color =
    styleName === "PARENTLEDGER_BLUE"
      ? "#1B4F72"
      : styleName === "BOLD_CREATOR"
        ? "#FFFFFF"
        : "#FFFFFF";
  const bg =
    styleName === "MINIMAL_LOWER_THIRD"
      ? "rgba(27,38,49,0.55)"
      : styleName === "TEXT_MESSAGE_STYLE"
        ? "rgba(232,244,252,0.95)"
        : "rgba(27,38,49,0.45)";

  return (
    <div
      style={{
        position: "absolute",
        left: 80,
        right: 80,
        bottom: styleName === "MINIMAL_LOWER_THIRD" ? 180 : 240,
        textAlign: "center",
      }}
    >
      <div
        style={{
          display: "inline-block",
          padding: "14px 22px",
          borderRadius: 18,
          background: bg,
          color: styleName === "TEXT_MESSAGE_STYLE" ? "#1B4F72" : color,
          fontSize: 42,
          fontWeight: 700,
          lineHeight: 1.2,
          whiteSpace: "pre-wrap",
        }}
      >
        {active.text}
      </div>
    </div>
  );
}

function SceneBody({
  scene,
  primaryColor,
  secondaryColor,
}: {
  scene: CompositionProps["scenes"][number];
  primaryColor: string;
  secondaryColor: string;
}) {
  const frame = useCurrentFrame();
  const scale = interpolate(frame, [0, scene.durationFrames], [1, 1.06], {
    extrapolateRight: "clamp",
  });

  if (scene.type === "HOOK" || scene.type === "TESTIMONIAL_STYLE") {
    return (
      <AbsoluteFill
        style={{
          justifyContent: "center",
          alignItems: "center",
          background: `linear-gradient(160deg, ${primaryColor} 0%, #0E6655 100%)`,
          padding: 80,
        }}
      >
        <div style={{ color: "white", fontSize: 64, fontWeight: 800, textAlign: "center", lineHeight: 1.15 }}>
          {scene.headline || scene.captionText}
        </div>
      </AbsoluteFill>
    );
  }

  if (scene.type === "TEXT_MESSAGE" && scene.messages) {
    return (
      <AbsoluteFill style={{ background: "#F4F8FB", padding: 60, justifyContent: "center" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {scene.messages.map((m, i) => (
            <div
              key={i}
              style={{
                alignSelf: m.from === "me" ? "flex-end" : "flex-start",
                background: m.from === "me" ? primaryColor : "#FFFFFF",
                color: m.from === "me" ? "white" : "#1B2631",
                padding: "16px 20px",
                borderRadius: 22,
                maxWidth: "75%",
                fontSize: 34,
                boxShadow: "0 8px 24px rgba(27,79,114,0.08)",
              }}
            >
              {m.text}
            </div>
          ))}
        </div>
      </AbsoluteFill>
    );
  }

  if (scene.type === "EXPENSE" || scene.type === "RECEIPT") {
    const expense = scene.expense ?? {
      label: "Soccer registration",
      amount: "$120.00",
      date: "Mar 12",
      status: "Shared",
    };
    return (
      <AbsoluteFill
        style={{
          background: "#F8FBFD",
          justifyContent: "center",
          alignItems: "center",
          padding: 60,
        }}
      >
        <div
          style={{
            width: 720,
            borderRadius: 28,
            background: "white",
            padding: 40,
            boxShadow: "0 20px 50px rgba(27,79,114,0.12)",
          }}
        >
          <div style={{ fontSize: 28, color: "#5D6D7E" }}>Shared expense</div>
          <div style={{ fontSize: 48, fontWeight: 700, color: "#1B2631", marginTop: 12 }}>
            {expense.label}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 28, fontSize: 36 }}>
            <span>{expense.amount}</span>
            <span style={{ color: secondaryColor }}>{expense.status}</span>
          </div>
          <div style={{ marginTop: 12, color: "#7F8C8D", fontSize: 28 }}>{expense.date}</div>
        </div>
      </AbsoluteFill>
    );
  }

  if (scene.type === "CALENDAR") {
    const blocks = scene.calendarBlocks ?? [
      { day: "Tue", label: "Parent A", color: primaryColor },
      { day: "Wed", label: "Parent B", color: secondaryColor },
      { day: "Thu", label: "Parent A", color: primaryColor },
    ];
    return (
      <AbsoluteFill style={{ background: "#F4F8FB", padding: 70, justifyContent: "center" }}>
        <div style={{ fontSize: 44, fontWeight: 700, color: "#1B2631", marginBottom: 28 }}>
          Custody week
        </div>
        <div style={{ display: "flex", gap: 16 }}>
          {blocks.map((b) => (
            <div
              key={b.day}
              style={{
                flex: 1,
                borderRadius: 22,
                background: b.color,
                color: "white",
                padding: 24,
                minHeight: 180,
              }}
            >
              <div style={{ fontSize: 28, opacity: 0.9 }}>{b.day}</div>
              <div style={{ fontSize: 34, fontWeight: 700, marginTop: 18 }}>{b.label}</div>
            </div>
          ))}
        </div>
      </AbsoluteFill>
    );
  }

  if (scene.type === "DISCLAIMER") {
    return (
      <AbsoluteFill
        style={{
          background: "#1B2631",
          justifyContent: "center",
          alignItems: "center",
          padding: 80,
        }}
      >
        <div style={{ color: "white", fontSize: 36, textAlign: "center", lineHeight: 1.4 }}>
          {scene.disclaimer || scene.supportingText}
        </div>
      </AbsoluteFill>
    );
  }

  if (scene.type === "CTA") {
    return (
      <AbsoluteFill
        style={{
          background: `linear-gradient(180deg, ${secondaryColor}, ${primaryColor})`,
          justifyContent: "center",
          alignItems: "center",
          padding: 80,
        }}
      >
        <div style={{ color: "white", fontSize: 56, fontWeight: 800, textAlign: "center" }}>
          {scene.cta || scene.headline}
        </div>
        <div style={{ color: "rgba(255,255,255,0.9)", fontSize: 30, marginTop: 24, textAlign: "center" }}>
          App Store · Google Play
        </div>
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill
      style={{
        background: "#EAF2F8",
        justifyContent: "center",
        alignItems: "center",
      }}
    >
      <div style={{ transform: `scale(${scale})` }}>
        <PhoneFrame>
          {scene.mediaUrl ? (
            <Img src={scene.mediaUrl} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
          ) : (
            <div
              style={{
                width: "100%",
                height: "100%",
                background: "linear-gradient(180deg,#dbeafe,#f8fafc)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: primaryColor,
                fontSize: 34,
                fontWeight: 700,
                padding: 40,
                textAlign: "center",
              }}
            >
              {scene.headline || scene.captionText || "ParentLedger"}
            </div>
          )}
        </PhoneFrame>
      </div>
    </AbsoluteFill>
  );
}

type ParentLedgerAdProps = CompositionProps & {
  themeBackground?: string;
};

export const ParentLedgerAd: React.FC<ParentLedgerAdProps> = (props) => {
  return (
    <AbsoluteFill style={{ background: props.themeBackground ?? "#F8FBFD" }}>
      {props.voiceoverUrl ? <Audio src={props.voiceoverUrl} volume={props.voiceVolume} /> : null}
      {props.scenes.map((scene) => (
        <Sequence key={scene.id} from={scene.startFrame} durationInFrames={scene.durationFrames}>
          <SceneBody
            scene={scene}
            primaryColor={props.primaryColor}
            secondaryColor={props.secondaryColor}
          />
        </Sequence>
      ))}
      <CaptionOverlay captions={props.captions} styleName={props.captionStyle} />
      {props.logoVisible ? (
        <div
          style={{
            position: "absolute",
            top: 48,
            left: 48,
            color: "#1B4F72",
            fontWeight: 800,
            fontSize: 28,
            background: "rgba(255,255,255,0.8)",
            padding: "8px 16px",
            borderRadius: 999,
          }}
        >
          {props.brandName}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

export const RealUserStory: React.FC<CompositionProps> = (props) => (
  <ParentLedgerAd {...props} themeBackground="linear-gradient(165deg, #E8EEF4 0%, #D5E0EB 55%, #C9D6E3 100%)" />
);
export const MessageConflict: React.FC<CompositionProps> = (props) => (
  <ParentLedgerAd {...props} themeBackground="linear-gradient(165deg, #FBF6EF 0%, #F3E8D8 55%, #EDE0CF 100%)" />
);
export const ExpenseReceipt: React.FC<CompositionProps> = (props) => (
  <ParentLedgerAd {...props} themeBackground="linear-gradient(165deg, #E8F6F3 0%, #D4EFE8 55%, #C5E8DF 100%)" />
);
export const CustodyCalendar: React.FC<CompositionProps> = (props) => (
  <ParentLedgerAd {...props} themeBackground="linear-gradient(165deg, #E6ECF5 0%, #C9D5E8 55%, #A8B9D4 100%)" />
);
export const LegalOrganization: React.FC<CompositionProps> = (props) => (
  <ParentLedgerAd {...props} themeBackground="linear-gradient(165deg, #ECEFF2 0%, #D8DEE5 55%, #C5CDD6 100%)" />
);
export const FeatureMontage: React.FC<CompositionProps> = (props) => (
  <ParentLedgerAd
    {...props}
    themeBackground="linear-gradient(135deg, #E8F0F8 0%, #E6F5F0 40%, #F0EAF6 70%, #E8F4FC 100%)"
  />
);

export const defaultCompositionProps: CompositionProps = {
  title: "Sample ParentLedger Ad",
  hook: "Wait… we agreed on Tuesday.",
  cta: "Download ParentLedger on the App Store or Google Play.",
  disclaimer: "ParentLedger helps organize information and is not a substitute for legal advice.",
  brandName: "ParentLedger",
  primaryColor: "#1B4F72",
  secondaryColor: "#148F77",
  accentColor: "#5DADE2",
  captionStyle: "CLEAN_WHITE",
  logoVisible: true,
  voiceVolume: 1,
  musicVolume: 0.15,
  voiceoverUrl: null,
  durationInFrames: 450,
  fps: 30,
  scenes: [
    {
      id: "1",
      type: "HOOK",
      startFrame: 0,
      durationFrames: 60,
      headline: "Wait… we agreed on Tuesday.",
      deviceFrame: false,
      logoVisible: true,
      transition: "FADE",
    },
    {
      id: "2",
      type: "SCREENSHOT",
      startFrame: 60,
      durationFrames: 150,
      headline: "Keep the schedule in one place",
      deviceFrame: true,
      logoVisible: true,
      transition: "FADE",
    },
    {
      id: "3",
      type: "CALENDAR",
      startFrame: 210,
      durationFrames: 120,
      deviceFrame: false,
      logoVisible: true,
      transition: "FADE",
    },
    {
      id: "4",
      type: "CTA",
      startFrame: 330,
      durationFrames: 120,
      cta: "Download ParentLedger on the App Store or Google Play.",
      deviceFrame: false,
      logoVisible: true,
      transition: "FADE",
    },
  ],
  captions: [
    { text: "Wait… we agreed on Tuesday.", startMs: 0, endMs: 2000, emphasisWords: ["Tuesday"] },
    {
      text: "I keep the schedule\nin ParentLedger.",
      startMs: 2000,
      endMs: 7000,
      emphasisWords: ["ParentLedger"],
    },
    {
      text: "Download ParentLedger",
      startMs: 11000,
      endMs: 15000,
      emphasisWords: ["Download"],
    },
  ],
};
