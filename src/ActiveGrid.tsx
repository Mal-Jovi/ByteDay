import { useApp } from "./store";
import { GridShortcut } from "./GridShortcut";

export function ActiveGrid(
  props: Omit<React.ComponentProps<typeof GridShortcut>, "steps">,
) {
  const { of } = useApp();
  return <GridShortcut {...props} steps={of("step")} />;
}
