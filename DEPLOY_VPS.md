# Hướng dẫn Deploy Badminton Vision PRO lên VPS (Ubuntu / Debian)

Tài liệu này hướng dẫn đưa ứng dụng lên VPS chạy 24/7 với **HTTPS chuẩn** (bắt buộc để iPhone / Android cấp quyền bật Camera 60fps).

---

## Yêu cầu chuẩn bị
1. **1 VPS Ubuntu 22.04 / 24.04** (hoặc Debian 12) — tối thiểu 1 vCPU, 1GB RAM, ổ cứng SSD 20GB+ để lưu video trận đấu.
2. **1 Tên miền (Domain)** đã trỏ bản ghi **DNS Type `A`** về IP công khai của VPS *(ví dụ: `cau-long.tenmien.com` → IP VPS)*.

---

## Các bước triển khai nhanh (khoảng 5 phút)

### Bước 1: Đưa thư mục `badminton-vision` lên VPS
Kết nối SSH vào VPS (`ssh root@<IP_VPS>`) và tải mã nguồn vào `/opt/badminton-vision`:

* **Cách A — Qua GitHub:**
  ```bash
  git clone <URL_REPO_CUA_BAN> /opt/app
  cd /opt/app/badminton-vision
  ```
* **Cách B — Upload trực tiếp từ máy Windows bằng `scp` (PowerShell trên máy bạn):**
  ```powershell
  scp -r "C:\Users\Tuan Hung\Downloads\themes\badminton-vision" root@<IP_VPS>:/opt/badminton-vision
  ```
  *(Nếu đã có video thử nghiệm cũ trong `data/videos/`, có thể xóa bớt trước hoặc giữ lại tùy ý.)*

---

### Bước 2: Chạy script cài đặt tự động (Node.js + PM2 + Nginx + SSL HTTPS)
Trên VPS, chạy 1 lệnh duy nhất (thay `tenmien.com` bằng tên miền thật của bạn):

```bash
cd /opt/badminton-vision
sudo bash deploy/setup-vps.sh tenmien.com email@cuaban.com
```

Script sẽ tự động làm toàn bộ:
1. Cài **Node.js 20 LTS**, **PM2**, **Nginx**, **Certbot** và **UFW Firewall**.
2. Tạo thư mục lưu dữ liệu trận đấu bền vững tại `/var/lib/badminton-vision` (`DATA_DIR` trong [ecosystem.config.js](./ecosystem.config.js)).
3. Cấu hình Nginx hỗ trợ upload video tới `160MB`, streaming seek `HTTP 206` và cache model AI `tracknet3_fp16.onnx` (`~22.7 MB`).
4. Khởi chạy app dưới quyền PM2 (tự bật lại nếu VPS khởi động lại).
5. Cấp chứng chỉ **HTTPS Let's Encrypt** miễn phí và tự chuyển `http://` sang `https://`.

---

### Bước 3: Kiểm tra & Vận hành hằng ngày
* Mở trên điện thoại / máy tính: **`https://tenmien.com`**
* Xem trạng thái server: `pm2 status`
* Xem nhật ký hoạt động: `pm2 logs badminton-vision`
* Cập nhật code mới:
  ```bash
  cd /opt/badminton-vision
  git pull
  pm2 reload badminton-vision
  ```
* Kiểm tra dung lượng video đã lưu tại `/var/lib/badminton-vision/videos`.

---

> [!TIP]
> **Mẹo kiểm soát dung lượng ổ cứng VPS:** Mỗi trận quay `800×450 @ 30fps` dài vài phút tốn khoảng `5–25 MB`. Nếu mở công khai cho nhiều CLB cùng dùng, bạn có thể xóa các trận cũ trực tiếp trên mục **03 Xem Lại & Lịch Sử → 🗑️ Xóa**, hoặc chạy `pm2 reload` sau khi cập nhật.
