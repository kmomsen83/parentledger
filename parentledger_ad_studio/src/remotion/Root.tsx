import { Composition } from "remotion";
import {
  CustodyCalendar,
  defaultCompositionProps,
  ExpenseReceipt,
  FeatureMontage,
  LegalOrganization,
  MessageConflict,
  RealUserStory,
} from "./compositions";
import type { CompositionProps } from "@/lib/schemas";

const FPS = 30;
const WIDTH = 1080;
const HEIGHT = 1920;

export const RemotionRoot: React.FC = () => {
  return (
    <>
      {(
        [
          ["RealUserStory", RealUserStory],
          ["MessageConflict", MessageConflict],
          ["ExpenseReceipt", ExpenseReceipt],
          ["CustodyCalendar", CustodyCalendar],
          ["LegalOrganization", LegalOrganization],
          ["FeatureMontage", FeatureMontage],
        ] as const
      ).map(([id, Comp]) => (
        <Composition
          key={id}
          id={id}
          component={Comp}
          durationInFrames={defaultCompositionProps.durationInFrames}
          fps={FPS}
          width={WIDTH}
          height={HEIGHT}
          defaultProps={defaultCompositionProps}
          calculateMetadata={({ props }: { props: CompositionProps }) => ({
            durationInFrames: props.durationInFrames,
            fps: props.fps || FPS,
          })}
        />
      ))}
    </>
  );
};
