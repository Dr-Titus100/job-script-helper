#!/bin/bash
#SBATCH --job-name=infer
#SBATCH --partition=gpu
#SBATCH --constraint=g5.xlarge
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=4
#SBATCH --mem=14G
#SBATCH --gres=gpu:1
#SBATCH --time=02:00:00
#SBATCH --array=1-8
#SBATCH --output=slurm-%A_%a.out

echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"
echo "Array task $SLURM_ARRAY_TASK_ID"

export OMP_NUM_THREADS=$SLURM_CPUS_PER_TASK

aws s3 cp "s3://my-lab-models/model.pt" . || { echo "Could not copy the input from S3" >&2; exit 1; }
export RESULTS_DIR="out/task-$SLURM_ARRAY_TASK_ID"
mkdir -p "$RESULTS_DIR"

python predict.py --model model.pt --shard $SLURM_ARRAY_TASK_ID --out "$RESULTS_DIR"

status=$?
aws s3 sync "$RESULTS_DIR/" "s3://my-lab-data/predictions/job-$SLURM_ARRAY_JOB_ID/task-$SLURM_ARRAY_TASK_ID/" || status=$?
exit $status
