import React, { useState } from 'react';
import { Box, Dialog, Text } from '@anthropic/ink';
import TextInput from '../../components/TextInput.js';
import type { LocalJSXCommandCall, LocalJSXCommandOnDone } from '../../types/command.js';
import { getProfiles, type Profile, saveProfile } from '../../utils/model/connections.js';
import { checkSavedServer } from '../providerServerCheck.js';

const INPUT_COLUMNS = 70;

async function storeKeyAndCheck(name: string, profile: Profile, apiKey: string): Promise<string> {
  try {
    const updated = { ...profile, apiKey };
    saveProfile(name, updated);
    return `Key saved for ${name}. ${await checkSavedServer(updated)}`;
  } catch (error) {
    return `Key not saved: ${error instanceof Error ? error.message : String(error)}`;
  }
}

function KeyPrompt({
  name,
  profile,
  onDone,
}: {
  name: string;
  profile: Profile;
  onDone: LocalJSXCommandOnDone;
}): React.ReactNode {
  const [value, setValue] = useState('');
  const [cursorOffset, setCursorOffset] = useState(0);
  const [working, setWorking] = useState(false);

  const submit = (typed: string) => {
    const apiKey = typed.trim();
    if (!apiKey) {
      onDone(`No key typed. ${name} is unchanged.`, { display: 'system' });
      return;
    }
    setWorking(true);
    void storeKeyAndCheck(name, profile, apiKey).then(message => onDone(message, { display: 'system' }));
  };

  return (
    <Dialog
      title={`Key for ${name}`}
      subtitle={profile.baseUrl}
      onCancel={() => onDone(`Cancelled. ${name} is unchanged.`, { display: 'system' })}
      color="background"
      hideInputGuide
    >
      <Box flexDirection="column">
        <Box>
          <Text>{'> '}</Text>
          <TextInput
            value={value}
            onChange={setValue}
            cursorOffset={cursorOffset}
            onChangeCursorOffset={setCursorOffset}
            onSubmit={submit}
            placeholder="(hidden input, the key is never displayed)"
            columns={INPUT_COLUMNS}
            showCursor
            mask="*"
          />
        </Box>
        {working && <Text dimColor>Saving and checking the server...</Text>}
        <Box marginTop={1}>
          <Text dimColor>Enter = save · Esc = cancel</Text>
        </Box>
      </Box>
    </Dialog>
  );
}

export const call: LocalJSXCommandCall = async (onDone, _context, args) => {
  const name = args.trim().toLowerCase();
  const profiles = getProfiles();
  const profile = profiles[name];
  if (!profile) {
    const saved = Object.keys(profiles).join(', ') || 'none';
    onDone(`Usage: /provider-key <saved server name>. Saved servers: ${saved}.`, { display: 'system' });
    return null;
  }
  return <KeyPrompt name={name} profile={profile} onDone={onDone} />;
};
