using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Threading;

namespace OpenPet
{
    [DataContract]
    internal sealed class CursorConfig
    {
        [DataMember(Name = "version")]
        public string Version { get; set; }

        [DataMember(Name = "imagePath")]
        public string ImagePath { get; set; }

        [DataMember(Name = "width")]
        public double Width { get; set; }

        [DataMember(Name = "height")]
        public double Height { get; set; }

        [DataMember(Name = "hotspotX")]
        public double HotspotX { get; set; }

        [DataMember(Name = "hotspotY")]
        public double HotspotY { get; set; }
    }

    internal sealed class CursorApplyException : Exception
    {
        public CursorApplyException(string message, Exception innerException)
            : base(message, innerException)
        {
        }
    }

    internal static class OpenPetSystemCursor
    {
        private const uint SPI_SETCURSORS = 0x0057;
        private const uint SYNCHRONIZE = 0x00100000;
        private const uint INFINITE = 0xFFFFFFFF;
        private const int LOGPIXELSX = 88;
        private const int LOGPIXELSY = 90;

        private static readonly uint[] TargetCursorIds = new uint[]
        {
            32512, // OCR_NORMAL
            32513, // OCR_IBEAM
            32514, // OCR_WAIT
            32515, // OCR_CROSS
            32516, // OCR_UP
            32642, // OCR_SIZENWSE
            32643, // OCR_SIZENESW
            32644, // OCR_SIZEWE
            32645, // OCR_SIZENS
            32646, // OCR_SIZEALL
            32648, // OCR_NO
            32649, // OCR_HAND
            32650  // OCR_APPSTARTING
        };

        [StructLayout(LayoutKind.Sequential)]
        private struct ICONINFO
        {
            [MarshalAs(UnmanagedType.Bool)]
            public bool fIcon;
            public int xHotspot;
            public int yHotspot;
            public IntPtr hbmMask;
            public IntPtr hbmColor;
        }

        private delegate bool ConsoleCtrlDelegate(uint ctrlType);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool GetIconInfo(IntPtr hIcon, out ICONINFO piconinfo);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr CreateIconIndirect(ref ICONINFO icon);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr CopyIcon(IntPtr hIcon);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool DestroyIcon(IntPtr hIcon);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool SetSystemCursor(IntPtr hcur, uint id);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool SystemParametersInfoW(uint uiAction, uint uiParam, IntPtr pvParam, uint fWinIni);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        private static extern IntPtr GetDC(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

        [DllImport("gdi32.dll")]
        private static extern int GetDeviceCaps(IntPtr hdc, int nIndex);

        [DllImport("gdi32.dll", SetLastError = true)]
        private static extern bool DeleteObject(IntPtr hObject);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetConsoleCtrlHandler(ConsoleCtrlDelegate handlerRoutine, bool add);

        private static readonly object SyncRoot = new object();
        private static bool cursorsModified;
        private static ConsoleCtrlDelegate ctrlHandler;

        private static string EscapeJson(string value)
        {
            if (string.IsNullOrEmpty(value)) return string.Empty;
            var sb = new StringBuilder(value.Length + 8);
            foreach (char ch in value)
            {
                switch (ch)
                {
                    case '\\': sb.Append("\\\\"); break;
                    case '"': sb.Append("\\\""); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (ch < 0x20) sb.AppendFormat("\\u{0:x4}", (int)ch);
                        else sb.Append(ch);
                        break;
                }
            }
            return sb.ToString();
        }

        private static void EmitEvent(string eventName, string version, string message = null)
        {
            var sb = new StringBuilder();
            sb.Append("{\"event\":\"").Append(EscapeJson(eventName)).Append("\"");
            if (!string.IsNullOrEmpty(version))
            {
                sb.Append(",\"version\":\"").Append(EscapeJson(version)).Append("\"");
            }
            if (!string.IsNullOrEmpty(message))
            {
                sb.Append(",\"message\":\"").Append(EscapeJson(message)).Append("\"");
            }
            sb.Append('}');
            lock (SyncRoot)
            {
                Console.Out.WriteLine(sb.ToString());
                Console.Out.Flush();
            }
        }

        private static void RestoreSystemCursors()
        {
            lock (SyncRoot)
            {
                if (!cursorsModified) return;
                cursorsModified = false;
                SystemParametersInfoW(SPI_SETCURSORS, 0, IntPtr.Zero, 0);
            }
        }

        private static CursorConfig LoadValidatedConfig(string configPath)
        {
            string unusedVersion;
            return LoadValidatedConfig(configPath, out unusedVersion);
        }

        private static CursorConfig LoadValidatedConfig(string configPath, out string rawVersion)
        {
            rawVersion = string.Empty;
            if (string.IsNullOrWhiteSpace(configPath) || !File.Exists(configPath))
            {
                throw new InvalidOperationException("Cursor config file does not exist");
            }

            byte[] bytes = File.ReadAllBytes(configPath);
            CursorConfig config;
            using (var ms = new MemoryStream(bytes))
            {
                var serializer = new DataContractJsonSerializer(typeof(CursorConfig));
                config = serializer.ReadObject(ms) as CursorConfig;
            }
            if (config == null) throw new InvalidOperationException("Cursor config is invalid");
            rawVersion = config.Version ?? string.Empty;
            if (string.IsNullOrWhiteSpace(config.Version)) throw new InvalidOperationException("version is required");
            if (string.IsNullOrWhiteSpace(config.ImagePath)) throw new InvalidOperationException("imagePath is required");
            if (double.IsNaN(config.Width) || double.IsInfinity(config.Width) || config.Width <= 0 ||
                double.IsNaN(config.Height) || double.IsInfinity(config.Height) || config.Height <= 0)
            {
                throw new InvalidOperationException("cursor dimensions must be positive");
            }
            if (double.IsNaN(config.HotspotX) || double.IsInfinity(config.HotspotX) ||
                double.IsNaN(config.HotspotY) || double.IsInfinity(config.HotspotY) ||
                config.HotspotX < 0 || config.HotspotY < 0 ||
                config.HotspotX > config.Width || config.HotspotY > config.Height)
            {
                throw new InvalidOperationException("cursor hotspot is outside the image bounds");
            }
            if (!File.Exists(config.ImagePath))
            {
                throw new InvalidOperationException("cursor image does not exist");
            }
            return config;
        }

        private static void GetSystemDpiScale(out double dpiScaleX, out double dpiScaleY)
        {
            dpiScaleX = 1.0;
            dpiScaleY = 1.0;
            IntPtr hdc = GetDC(IntPtr.Zero);
            if (hdc == IntPtr.Zero) return;
            try
            {
                int dpiX = GetDeviceCaps(hdc, LOGPIXELSX);
                int dpiY = GetDeviceCaps(hdc, LOGPIXELSY);
                if (dpiX > 0) dpiScaleX = Math.Max(1.0, dpiX / 96.0);
                if (dpiY > 0) dpiScaleY = Math.Max(1.0, dpiY / 96.0);
            }
            finally
            {
                ReleaseDC(IntPtr.Zero, hdc);
            }
        }

        private static IntPtr CreateCursorHandle(CursorConfig config)
        {
            double dpiScaleX;
            double dpiScaleY;
            GetSystemDpiScale(out dpiScaleX, out dpiScaleY);
            int targetWidth = Math.Max(16, Math.Min(256, (int)Math.Round(config.Width * dpiScaleX)));
            int targetHeight = Math.Max(16, Math.Min(256, (int)Math.Round(config.Height * dpiScaleY)));
            double scaleX = targetWidth / config.Width;
            double scaleY = targetHeight / config.Height;
            int hotspotX = Math.Max(0, Math.Min(targetWidth - 1, (int)Math.Round(config.HotspotX * scaleX)));
            int hotspotY = Math.Max(0, Math.Min(targetHeight - 1, (int)Math.Round(config.HotspotY * scaleY)));

            using (var sourceStream = new FileStream(config.ImagePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            using (var sourceImage = Image.FromStream(sourceStream, false, false))
            using (var scaled = new Bitmap(targetWidth, targetHeight, PixelFormat.Format32bppArgb))
            {
                using (var graphics = Graphics.FromImage(scaled))
                {
                    graphics.Clear(Color.Transparent);
                    graphics.CompositingMode = CompositingMode.SourceOver;
                    graphics.CompositingQuality = CompositingQuality.HighQuality;
                    graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
                    graphics.SmoothingMode = SmoothingMode.HighQuality;
                    graphics.DrawImage(sourceImage, new Rectangle(0, 0, targetWidth, targetHeight));
                }

                IntPtr hIcon = scaled.GetHicon();
                if (hIcon == IntPtr.Zero)
                {
                    throw new InvalidOperationException("Failed to create Win32 icon handle from cursor bitmap");
                }

                ICONINFO info;
                try
                {
                    if (!GetIconInfo(hIcon, out info))
                    {
                        throw new InvalidOperationException("GetIconInfo failed for cursor bitmap");
                    }
                    try
                    {
                        info.fIcon = false;
                        info.xHotspot = hotspotX;
                        info.yHotspot = hotspotY;
                        IntPtr hCursor = CreateIconIndirect(ref info);
                        if (hCursor == IntPtr.Zero)
                        {
                            throw new InvalidOperationException("CreateIconIndirect failed for custom cursor");
                        }
                        return hCursor;
                    }
                    finally
                    {
                        if (info.hbmColor != IntPtr.Zero) DeleteObject(info.hbmColor);
                        if (info.hbmMask != IntPtr.Zero) DeleteObject(info.hbmMask);
                    }
                }
                finally
                {
                    DestroyIcon(hIcon);
                }
            }
        }

        private static string ApplyValidatedConfig(CursorConfig config)
        {
            if (config == null) throw new ArgumentNullException("config");
            IntPtr baseCursor = CreateCursorHandle(config);
            try
            {
                lock (SyncRoot)
                {
                    cursorsModified = true;
                    foreach (uint cursorId in TargetCursorIds)
                    {
                        IntPtr copy = CopyIcon(baseCursor);
                        if (copy == IntPtr.Zero)
                        {
                            throw new InvalidOperationException("CopyIcon failed for cursor slot " + cursorId);
                        }
                        if (!SetSystemCursor(copy, cursorId))
                        {
                            DestroyIcon(copy);
                            throw new InvalidOperationException("SetSystemCursor failed for cursor slot " + cursorId);
                        }
                    }
                }
                return config.Version;
            }
            catch (Exception ex)
            {
                RestoreSystemCursors();
                throw new CursorApplyException(ex.Message, ex);
            }
            finally
            {
                DestroyIcon(baseCursor);
            }
        }

        private static string ApplyConfig(string configPath)
        {
            CursorConfig config = LoadValidatedConfig(configPath);
            return ApplyValidatedConfig(config);
        }

        private static string GetArgument(string[] args, string flag)
        {
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (string.Equals(args[i], flag, StringComparison.Ordinal))
                {
                    return args[i + 1];
                }
            }
            return null;
        }

        private static void StartParentWatchdog(uint parentPid)
        {
            if (parentPid == 0) return;
            IntPtr hParent = OpenProcess(SYNCHRONIZE, false, parentPid);
            if (hParent == IntPtr.Zero)
            {
                RestoreSystemCursors();
                Environment.Exit(0);
                return;
            }

            var thread = new Thread(delegate()
            {
                try
                {
                    WaitForSingleObject(hParent, INFINITE);
                }
                finally
                {
                    CloseHandle(hParent);
                    RestoreSystemCursors();
                    Environment.Exit(0);
                }
            });
            thread.IsBackground = true;
            thread.Name = "OpenPetCursorParentWatchdog";
            thread.Start();
        }

        public static int Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }
            Console.InputEncoding = new UTF8Encoding(false);
            Console.OutputEncoding = new UTF8Encoding(false);

            if (args != null && Array.IndexOf(args, "--restore") >= 0)
            {
                SystemParametersInfoW(SPI_SETCURSORS, 0, IntPtr.Zero, 0);
                return 0;
            }

            string configPath = args != null ? GetArgument(args, "--config") : null;
            string parentPidRaw = args != null ? GetArgument(args, "--parent-pid") : null;
            uint parentPid = 0;
            if (!string.IsNullOrWhiteSpace(parentPidRaw))
            {
                uint.TryParse(parentPidRaw, out parentPid);
            }

            if (string.IsNullOrWhiteSpace(configPath))
            {
                EmitEvent("error", null, "--config is required");
                return 2;
            }

            AppDomain.CurrentDomain.ProcessExit += delegate { RestoreSystemCursors(); };
            ctrlHandler = delegate(uint ctrlType)
            {
                RestoreSystemCursors();
                return false;
            };
            SetConsoleCtrlHandler(ctrlHandler, true);

            try
            {
                string version = ApplyConfig(configPath);
                StartParentWatchdog(parentPid);
                EmitEvent("ready", version);
            }
            catch (Exception ex)
            {
                RestoreSystemCursors();
                Console.Error.WriteLine(ex.Message);
                EmitEvent("error", null, ex.Message);
                return 1;
            }

            int exitCode = 0;
            try
            {
                string line;
                while ((line = Console.In.ReadLine()) != null)
                {
                    string command = line.Trim();
                    if (string.Equals(command, "stop", StringComparison.OrdinalIgnoreCase))
                    {
                        break;
                    }
                    if (string.Equals(command, "reload", StringComparison.OrdinalIgnoreCase))
                    {
                        string attemptedVersion = string.Empty;
                        try
                        {
                            CursorConfig config = LoadValidatedConfig(configPath, out attemptedVersion);
                            attemptedVersion = config.Version;
                            string updatedVersion = ApplyValidatedConfig(config);
                            EmitEvent("updated", updatedVersion);
                        }
                        catch (CursorApplyException ex)
                        {
                            EmitEvent("error", attemptedVersion, ex.Message);
                            exitCode = 1;
                            break;
                        }
                        catch (Exception ex)
                        {
                            EmitEvent("error", attemptedVersion, ex.Message);
                        }
                    }
                }
            }
            finally
            {
                RestoreSystemCursors();
            }

            return exitCode;
        }
    }
}
