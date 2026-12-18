import { type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Workspace } from '../../core/workspace';
import { type Mention } from '../../core/resources';
import { common, ios, useColors } from '../parts';

export type ToolProps = {
  ws: Workspace;
  initial?: string;
  close: () => void;
  attach?: (item: Mention) => void;
};
export function Panel({ back, children }: { back: () => void; children: ReactNode }) {
  const c = useColors(),
    safe = useSafeAreaInsets();
  return (
    <Modal
      visible
      presentationStyle="fullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={['portrait', 'landscape', 'portrait-upside-down']}
      onRequestClose={back}
      animationType="slide"
    >
      <KeyboardAvoidingView
        behavior={ios ? 'padding' : undefined}
        style={[
          common.fill,
          {
            backgroundColor: c.bg,
            paddingTop: safe.top,
            paddingBottom: Math.max(8, safe.bottom),
            paddingLeft: safe.left,
            paddingRight: safe.right,
          },
        ]}
      >
        {children}
      </KeyboardAvoidingView>
    </Modal>
  );
}
