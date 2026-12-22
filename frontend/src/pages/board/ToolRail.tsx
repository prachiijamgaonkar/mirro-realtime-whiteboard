import React from 'react';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import Tooltip from '@mui/material/Tooltip';
import SelectIcon from '@mui/icons-material/NearMeOutlined';
import HandIcon from '@mui/icons-material/PanToolOutlined';
import StickyIcon from '@mui/icons-material/StickyNote2Outlined';
import RectIcon from '@mui/icons-material/CropSquare';
import EllipseIcon from '@mui/icons-material/CircleOutlined';
import TextIcon from '@mui/icons-material/TextFields';
import ConnectorIcon from '@mui/icons-material/NorthEast';
import FrameIcon from '@mui/icons-material/CropFree';
import MicIcon from '@mui/icons-material/MicNone';
import CommentIcon from '@mui/icons-material/ChatBubbleOutlined';
import UndoIcon from '@mui/icons-material/Undo';
import RedoIcon from '@mui/icons-material/Redo';
import type { Tool } from '../../engine';

const TOOLS: [Tool, string, typeof SelectIcon][] = [
  ['select', 'Select (V)', SelectIcon], ['hand', 'Pan (H / hold Space)', HandIcon], ['sticky', 'Sticky note (S)', StickyIcon], ['rect', 'Rectangle (R)', RectIcon],
  ['ellipse', 'Ellipse (O)', EllipseIcon], ['text', 'Text (T)', TextIcon], ['connector', 'Connector (C)', ConnectorIcon], ['frame', 'Frame (F)', FrameIcon],
];

function RailButton({ title, on, disabled, onClick, children }: { title: string; on?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip title={title} placement="right" describeChild>
      <span>{/* a disabled button fires no events, so the tooltip needs this wrapper */}
        <IconButton aria-label={title} aria-pressed={on} disabled={disabled} onClick={onClick}
          sx={{ borderRadius: 2, p: 0.9, ...(on && { bgcolor: 'primary.main', color: '#fff', '&:hover': { bgcolor: 'primary.dark' } }) }}>{children}</IconButton>
      </span>
    </Tooltip>
  );
}

type Props = { tool: Tool; canEdit: boolean; canComment: boolean; listening: boolean; onTool: (t: Tool) => void; onVoice: () => void; onComment: () => void; onUndo: () => void; onRedo: () => void };

export function ToolRail({ tool, canEdit, canComment, listening, onTool, onVoice, onComment, onUndo, onRedo }: Props) {
  return (
    <Paper elevation={3} sx={{ position: 'absolute', left: 12, top: 68, zIndex: 10, p: 0.5, display: 'flex', flexDirection: 'column', gap: 0.25, maxHeight: 'calc(100vh - 136px)', overflowY: 'auto' }}>
      {TOOLS.map(([t, title, Icon]) => <RailButton key={t} title={title} on={tool === t} disabled={!canEdit && t !== 'select' && t !== 'hand'} onClick={() => onTool(t)}><Icon fontSize="small" /></RailButton>)}
      <Divider />
      <RailButton title={listening ? 'Stop voice notes' : 'Voice notes: each phrase becomes a sticky note'} on={listening} disabled={!canEdit} onClick={onVoice}><MicIcon fontSize="small" /></RailButton>
      <RailButton title="Comment on selected object" disabled={!canComment} onClick={onComment}><CommentIcon fontSize="small" /></RailButton>
      <RailButton title="Undo (Ctrl+Z)" disabled={!canEdit} onClick={onUndo}><UndoIcon fontSize="small" /></RailButton>
      <RailButton title="Redo (Ctrl+Shift+Z)" disabled={!canEdit} onClick={onRedo}><RedoIcon fontSize="small" /></RailButton>
    </Paper>
  );
}
