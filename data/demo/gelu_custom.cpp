#include "kernel_operator.h"

using namespace AscendC;

constexpr int32_t TILE = 256;

class KernelGelu {
public:
    __aicore__ inline KernelGelu() {}

    __aicore__ inline void Init(GM_ADDR x, GM_ADDR y, int32_t total) {
        xGm.SetGlobalBuffer((__gm__ float*)x, total);
        yGm.SetGlobalBuffer((__gm__ float*)y, total);
        pipe.InitBuffer(inQueue, 1, TILE * sizeof(float));
        pipe.InitBuffer(outQueue, 1, TILE * sizeof(float));
        this->total = total;
    }

    __aicore__ inline void Process() {
        int32_t loops = (total + TILE - 1) / TILE;
        for (int32_t i = 0; i < loops; ++i) {
            int32_t offset = i * TILE;
            int32_t len = (offset + TILE <= total) ? TILE : (total - offset);
            CopyIn(offset, len);
            Compute(len);
            CopyOut(offset, len);
        }
    }

private:
    __aicore__ inline void CopyIn(int32_t offset, int32_t len) {
        LocalTensor<float> xLocal = inQueue.AllocTensor<float>();
        DataCopy(xLocal, xGm[offset], len);
        inQueue.EnQue(xLocal);
    }

    __aicore__ inline void Compute(int32_t len) {
        LocalTensor<float> xLocal = inQueue.DeQue<float>();
        LocalTensor<float> yLocal = outQueue.AllocTensor<float>();
        // Approx GELU: 0.5 * x * (1 + tanh(sqrt(2/pi) * (x + 0.044715 * x^3)))
        Muls(yLocal, xLocal, 0.044715f, len);
        Mul(yLocal, yLocal, xLocal, len);
        Mul(yLocal, yLocal, xLocal, len);
        Add(yLocal, yLocal, xLocal, len);
        Muls(yLocal, yLocal, 0.79788456f, len);
        Tanh(yLocal, yLocal, len);
        Adds(yLocal, yLocal, 1.0f, len);
        Mul(yLocal, yLocal, xLocal, len);
        Muls(yLocal, yLocal, 0.5f, len);
        outQueue.EnQue(yLocal);
        inQueue.FreeTensor(xLocal);
    }

    __aicore__ inline void CopyOut(int32_t offset, int32_t len) {
        LocalTensor<float> yLocal = outQueue.DeQue<float>();
        DataCopy(yGm[offset], yLocal, len);
        outQueue.FreeTensor(yLocal);
    }

    TPipe pipe;
    TQue<QuePosition::VECIN, 1> inQueue;
    TQue<QuePosition::VECOUT, 1> outQueue;
    GlobalTensor<float> xGm;
    GlobalTensor<float> yGm;
    int32_t total = 0;
};

extern "C" __global__ __aicore__ void gelu_custom(GM_ADDR x, GM_ADDR y, int32_t total) {
    KernelGelu op;
    op.Init(x, y, total);
    op.Process();
}
