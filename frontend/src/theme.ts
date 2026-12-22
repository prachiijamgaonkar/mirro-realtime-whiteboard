import { createTheme } from '@mui/material/styles';

/** One place for colours, corners and control defaults. */
export const theme = createTheme({
  palette: {
    primary: { main: '#4f46e5', dark: '#4338ca' },
    background: { default: '#f5f6fb' },
    text: { primary: '#111827', secondary: '#6b7280' },
  },
  shape: { borderRadius: 10 },
  typography: {
    fontFamily: "Inter, system-ui, -apple-system, 'Segoe UI', sans-serif",
    button: { textTransform: 'none', fontWeight: 600 },
    h4: { fontSize: 26, fontWeight: 700 },
    h5: { fontSize: 22, fontWeight: 700 },
    h6: { fontSize: 16, fontWeight: 700 },
  },
  components: {
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiTextField: { defaultProps: { size: 'small' } },
    MuiTooltip: { defaultProps: { enterDelay: 400 } },
  },
});
