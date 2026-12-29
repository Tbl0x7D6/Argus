import { useEffect, useRef, useState } from 'react';
import { Keyboard, TextInput, useWindowDimensions } from 'react-native';
import { Mic } from 'lucide-react-native';
import { insertSpeech } from '../../core/speech';
import { Field, IconButton, NoticeBar, useColors, useKeyboardHeight } from '../parts';
import { Dictation } from './Dictation';

type Props = {
  label: string;
  testID: string;
  value: string;
  placeholder: string;
  onChangeText: (text: string) => void;
  autoFocus?: boolean;
  editable?: boolean;
  secureTextEntry?: boolean;
};

// The field belongs to one quote or question. Closing its editor also
// unmounts the recorder, so a late result cannot reach the next field.
export function DictationField({ value, onChangeText, ...props }: Props) {
  const c = useColors();
  const room = useWindowDimensions().height - useKeyboardHeight();
  const field = useRef<React.ComponentRef<typeof TextInput>>(null);
  const caret = useRef(value.length);
  const [recordAt, setRecordAt] = useState<number>();
  const [resumeAt, setResumeAt] = useState<number>();
  const [warning, setWarning] = useState<string>();
  const secret = !!props.secureTextEntry;

  useEffect(() => {
    if (resumeAt === undefined || recordAt !== undefined) return;
    // Restore the cursor once the recording sheet releases the keyboard.
    const timer = setTimeout(() => {
      field.current?.focus();
      field.current?.setSelection(resumeAt, resumeAt);
      setResumeAt(undefined);
    }, 180);
    return () => clearTimeout(timer);
  }, [recordAt, resumeAt]);

  return (
    <>
      <Field
        {...props}
        ref={field}
        value={value}
        onChangeText={(text) => {
          caret.current = text.length;
          setResumeAt(undefined);
          onChangeText(text);
        }}
        onSelectionChange={({ nativeEvent: { selection } }) => {
          if (recordAt === undefined && resumeAt === undefined)
            caret.current = selection.start === selection.end ? selection.start : -1;
        }}
        autoComplete="off"
        importantForAutofill="no"
        textContentType="none"
        selectTextOnFocus={false}
        multiline={!secret}
        style={
          secret
            ? undefined
            : {
                minHeight: room < 240 ? 48 : 76,
                maxHeight: Math.max(64, Math.min(224, room * 0.42)),
                textAlignVertical: 'top',
              }
        }
        tail={
          !secret && (
            <IconButton
              icon={Mic}
              size={20}
              color={c.sub}
              label={'语音输入 · ' + props.label}
              testID={props.testID + '-voice'}
              disabled={props.editable === false}
              style={{ alignSelf: 'flex-end', marginRight: -9, marginBottom: 3 }}
              onPress={() => {
                setRecordAt(caret.current);
                Keyboard.dismiss();
              }}
            />
          )
        }
      />
      {warning ? <NoticeBar text={warning} close={() => setWarning(undefined)} /> : null}
      {recordAt !== undefined && !secret && (
        <Dictation
          target={props.label}
          close={() => setRecordAt(undefined)}
          insert={(text, notice) => {
            const next = insertSpeech(value, recordAt, text);
            caret.current = next.caret;
            setResumeAt(next.caret);
            setWarning(notice);
            onChangeText(next.value);
          }}
        />
      )}
    </>
  );
}
