#!/bin/bash
#SBATCH --job-name=train
#SBATCH --account=abcd-delta-gpu
#SBATCH --partition=gpuA40x4
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=16
#SBATCH --mem=60G
#SBATCH --gpus-per-node=1
#SBATCH --time=08:00:00
#SBATCH --output=slurm-%j.out

echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"

module load anaconda3_gpu
export OMP_NUM_THREADS=$SLURM_CPUS_PER_TASK

python train.py
