#!/bin/bash
#SBATCH --job-name=sim
#SBATCH --account=abc123
#SBATCH --partition=batch
#SBATCH --nodes=4
#SBATCH --ntasks=32
#SBATCH --cpus-per-task=7
#SBATCH --gpus-per-node=8
#SBATCH --time=02:00:00
#SBATCH --output=slurm-%j.out

echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"

module load PrgEnv-gnu rocm
export OMP_NUM_THREADS=$SLURM_CPUS_PER_TASK

srun --gpus-per-task=1 --gpu-bind=closest ./sim
