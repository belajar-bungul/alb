/** @odoo-module **/

import { rpc } from "@web/core/network/rpc";
import publicWidget from "@web/legacy/js/public/public_widget";

const MODEL_URL = "/auth_face_login/static/src/js/weights";

publicWidget.registry.faceLogin = publicWidget.Widget.extend({
    selector: ".face_login_link",
    events: {
        click: "_onclick",
    },

    async _onclick(ev) {
        ev.preventDefault();

        this.isRecognitionActive = false;
        this.currentStream = null;
        this.noMatchCount = 0;
        this.labeledDescriptors = [];

        try {
            // ===============================
            // 1️⃣ Overlay wrapper (centered)
            // ===============================
            this.cameraWrapper = document.createElement("div");
            this.cameraWrapper.className = "face-camera-wrapper";
            document.body.appendChild(this.cameraWrapper);

            // ===============================
            // 2️⃣ Video element
            // ===============================
            this.video = document.createElement("video");
            this.video.autoplay = true;
            this.video.playsInline = true;
            this.video.className = "face-camera-video";
            this.cameraWrapper.appendChild(this.video);

            // ===============================
            // 3️⃣ Status indicator
            // ===============================
            this.statusIndicator = document.createElement("div");
            this.statusIndicator.className = "face-status-indicator";
            this.statusIndicator.textContent = "Ready to scan";
            this.cameraWrapper.appendChild(this.statusIndicator);

            // ===============================
            // 4️⃣ Button container
            // ===============================
            this.buttonContainer = document.createElement("div");
            this.buttonContainer.className = "face-button-container";
            
            this.scanButton = document.createElement("button");
            this.scanButton.className = "btn btn-primary face-scan-button";
            this.scanButton.textContent = "Start Scan";
            this.scanButton.onclick = () => this.startFaceRecognition();
            
            this.cancelButton = document.createElement("button");
            this.cancelButton.className = "btn btn-secondary face-cancel-button";
            this.cancelButton.textContent = "Cancel";
            this.cancelButton.onclick = () => this.stopCamera();
            
            this.buttonContainer.appendChild(this.scanButton);
            this.buttonContainer.appendChild(this.cancelButton);
            this.cameraWrapper.appendChild(this.buttonContainer);

            // ===============================
            // 5️⃣ Load face-api.js
            // ===============================
            if (!window.faceapi) {
                await new Promise((resolve, reject) => {
                    const script = document.createElement("script");
                    script.src = "/auth_face_login/static/src/js/face-api.min.js";
                    script.onload = resolve;
                    script.onerror = reject;
                    document.body.appendChild(script);
                });
            }

            // ===============================
            // 6️⃣ Load models
            // ===============================
            this.updateStatus("Loading models...", "info");
            await Promise.all([
                faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL),
                faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
                faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
                faceapi.nets.faceExpressionNet.loadFromUri(MODEL_URL),
            ]);

            // ===============================
            // 7️⃣ Start camera
            // ===============================
            this.updateStatus("Starting camera...", "info");
            this.currentStream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: "user" },
                audio: false,
            });

            this.video.srcObject = this.currentStream;

            await new Promise((resolve) => {
                this.video.onloadedmetadata = () => {
                    this.video.play();
                    resolve();
                };
            });

            this.updateStatus("Camera ready. Click 'Start Scan' to begin", "ready");
            
        } catch (err) {
            console.error(err);
            this.updateStatus("Failed to initialize camera", "error");
            setTimeout(() => this.stopCamera(), 3000);
        }
    },

    async startFaceRecognition() {
        try {
            this.isRecognitionActive = true;
            this.noMatchCount = 0;
            this.scanButton.disabled = true;
            this.scanButton.textContent = "Scanning...";
            
            // ===============================
            // 1️⃣ Fetch employee faces
            // ===============================
            this.updateStatus("Loading employee data...", "info");
            const employees = await rpc("/auth/face/employee_challenge");
            if (!employees || !employees.length) {
                this.updateStatus("No employee face data", "error");
                this.scanButton.disabled = false;
                this.scanButton.textContent = "Start Scan";
                return;
            }

            // ===============================
            // 2️⃣ Build descriptors
            // ===============================
            this.updateStatus("Processing face data...", "info");
            for (const emp of employees) {
                const img = document.createElement("img");
                img.src = `data:image/jpeg;base64,${emp.image}`;
                img.style.display = "none";
                document.body.appendChild(img);

                await new Promise((res, rej) => {
                    img.onload = res;
                    img.onerror = rej;
                });

                const detection = await faceapi
                    .detectSingleFace(img)
                    .withFaceLandmarks()
                    .withFaceDescriptor();

                if (detection) {
                    const labeled = new faceapi.LabeledFaceDescriptors(
                        emp.login,
                        [detection.descriptor]
                    );

                    this.labeledDescriptors.push({
                        descriptor: labeled,
                        token: emp.token,
                        password: emp.password,
                    });
                }

                img.remove();
            }

            if (!this.labeledDescriptors.length) {
                this.updateStatus("Failed to read face data", "error");
                this.scanButton.disabled = false;
                this.scanButton.textContent = "Start Scan";
                return;
            }

            // ===============================
            // 3️⃣ Face matcher
            // ===============================
            this.faceMatcher = new faceapi.FaceMatcher(
                this.labeledDescriptors.map((e) => e.descriptor),
                0.4
            );

            // ===============================
            // 4️⃣ Canvas (hidden)
            // ===============================
            const canvas = faceapi.createCanvasFromMedia(this.video);
            canvas.style.display = "none";
            document.body.appendChild(canvas);

            const displaySize = {
                width: this.video.videoWidth,
                height: this.video.videoHeight,
            };

            faceapi.matchDimensions(canvas, displaySize);

            // ===============================
            // 5️⃣ Recognition loop
            // ===============================
            this.updateStatus("Scanning for face...", "scanning");
            
            const processFrame = async () => {
                if (!this.isRecognitionActive) return;

                const detection = await faceapi
                    .detectSingleFace(this.video)
                    .withFaceLandmarks()
                    .withFaceDescriptor();

                if (detection) {
                    const resized = faceapi.resizeResults(
                        detection,
                        displaySize
                    );

                    const match = this.faceMatcher.findBestMatch(
                        resized.descriptor
                    );

                    if (match.label !== "unknown") {
                        const employee = this.labeledDescriptors.find(
                            (e) => e.descriptor.label === match.label
                        );

                        this.isRecognitionActive = false;
                        this.updateStatus("Login successful!", "success");
                        
                        setTimeout(() => {
                            this.stopCamera(canvas);
                            
                            const form = document.querySelector(
                                "form.oe_login_form"
                            );

                            form.querySelector(
                                'input[name="login"]'
                            ).value = match.label;
                            form.querySelector(
                                'input[name="password"]'
                            ).value = employee.password;
                            form.querySelector(
                                'input[name="face_token"]'
                            ).value = employee.token;
                            form.querySelector(
                                'input[name="type"]'
                            ).value = "face";

                            form.submit();
                        }, 1500);
                        return;
                    } else {
                        this.noMatchCount++;
                        if (this.noMatchCount >= 5) {
                            this.updateStatus("Face not recognized", "error");
                            setTimeout(() => {
                                this.isRecognitionActive = false;
                                this.scanButton.disabled = false;
                                this.scanButton.textContent = "Start Scan";
                                this.updateStatus("Ready to scan", "ready");
                            }, 2000);
                            return;
                        }
                    }
                }

                if (this.isRecognitionActive) {
                    setTimeout(processFrame, 200);
                }
            };

            processFrame();
            
        } catch (err) {
            console.error(err);
            this.updateStatus("Scan failed", "error");
            this.scanButton.disabled = false;
            this.scanButton.textContent = "Start Scan";
        }
    },

    updateStatus(message, type = "info") {
        if (!this.statusIndicator) return;
        
        this.statusIndicator.textContent = message;
        this.statusIndicator.className = "face-status-indicator";
        
        switch(type) {
            case "success":
                this.statusIndicator.classList.add("status-success");
                break;
            case "error":
                this.statusIndicator.classList.add("status-error");
                break;
            case "info":
                this.statusIndicator.classList.add("status-info");
                break;
            case "ready":
                this.statusIndicator.classList.add("status-ready");
                break;
            case "scanning":
                this.statusIndicator.classList.add("status-scanning");
                break;
        }
    },

    // ===============================
    // 🛑 Stop camera & cleanup
    // ===============================
    stopCamera(canvas = null) {
        this.isRecognitionActive = false;

        if (this.currentStream) {
            this.currentStream.getTracks().forEach((t) => t.stop());
            this.currentStream = null;
        }

        if (this.video) {
            this.video.srcObject = null;
            this.video.remove();
            this.video = null;
        }

        if (this.cameraWrapper) {
            this.cameraWrapper.remove();
            this.cameraWrapper = null;
        }

        if (canvas && canvas.parentNode) {
            canvas.remove();
        }

        this.faceMatcher = null;
        this.noMatchCount = 0;
        this.statusIndicator = null;
        this.buttonContainer = null;
        this.scanButton = null;
        this.cancelButton = null;
    },
});